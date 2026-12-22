//! File watching (FR-FILE-04, S10): the front end names the files it cares about (open tabs, the active custom
//! style, settings.json); the shell watches their *folders* (editors often save by writing a temp file and renaming
//! it over the target, which a watch on the file itself misses), keeps only events for the named files, waits 200 ms
//! after the last event for a path (one save is several events) and emits one `file-event` per path:
//! `{type: "changed", path, mtime}` or `{type: "removed", path}`.
//!
//! The Files tree (S20) names whole folders instead (`watch_dirs`): a file or folder that appears, goes away or is renamed
//! directly in one of them is reported as one `dir-event` with the path of the folder.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde_json::json;
use tauri::{AppHandle, Emitter};

use crate::{files, logging};

/// An event for a path is reported this long after the last one for the same path.
pub const DEBOUNCE: Duration = Duration::from_millis(200);

/// Paths with a pending event: lower-case key -> (path as the front end named it, time of the last event).
type Pending = Arc<Mutex<HashMap<String, (String, Instant)>>>;

/// The key two spellings of one Windows path share.
pub fn key_of(path: &str) -> String {
    path.replace('/', "\\").to_lowercase()
}

/// The path with the symlinks of its folder resolved (the file itself may be gone or not there yet).
#[cfg(not(windows))]
fn real_path(path: &str) -> Option<String> {
    let p = Path::new(path);
    let dir = p.parent()?.canonicalize().ok()?;
    Some(dir.join(p.file_name()?).to_string_lossy().into_owned())
}

fn dir_key(path: &str) -> Option<String> {
    Path::new(path).parent().map(|d| key_of(&d.to_string_lossy()))
}

/// What the front end asked to watch, and the folder watchers that serve it.
pub struct Registry {
    /// key -> path as named.
    files: HashMap<String, String>,
    /// folder key -> (folder, its watcher).
    dirs: HashMap<String, (PathBuf, RecommendedWatcher)>,
    pending: Pending,
    /// The named files as the notify callbacks (on notify's own thread) see them.
    named: Arc<Mutex<HashMap<String, String>>>,
}

impl Registry {
    pub fn new(pending: Pending) -> Self {
        Registry { files: HashMap::new(), dirs: HashMap::new(), pending, named: Default::default() }
    }

    fn make_watcher(&self, dir: &Path) -> Result<RecommendedWatcher, String> {
        let pending = self.pending.clone();
        let named = self.named.clone();
        let mut w = notify::recommended_watcher(move |res: notify::Result<notify::Event>| match res {
            Ok(ev) => {
                if matches!(ev.kind, EventKind::Access(_)) {
                    return;
                }
                let named = named.lock().unwrap_or_else(|e| e.into_inner());
                let mut p = pending.lock().unwrap_or_else(|e| e.into_inner());
                for path in &ev.paths {
                    let key = key_of(&path.to_string_lossy());
                    if let Some(orig) = named.get(&key) {
                        // Keyed by the path as named, so its real-path spelling is the same entry.
                        p.insert(key_of(orig), (orig.clone(), Instant::now()));
                    }
                }
            }
            Err(e) => logging::warn(&format!("watch error: {e}")),
        })
        .map_err(|e| e.to_string())?;
        w.watch(dir, RecursiveMode::NonRecursive).map_err(|e| e.to_string())?;
        Ok(w)
    }

    fn publish(&self) {
        #[allow(unused_mut)]
        let mut named = self.files.clone();
        // macOS reports events under the real path (`/var/...` is `/private/var/...`): name that spelling too.
        #[cfg(not(windows))]
        for path in self.files.values() {
            if let Some(real) = real_path(path) {
                named.entry(key_of(&real)).or_insert_with(|| path.clone());
            }
        }
        *self.named.lock().unwrap_or_else(|e| e.into_inner()) = named;
    }

    pub fn watch(&mut self, path: &str) -> Result<(), String> {
        let key = key_of(path);
        let dk = dir_key(path).ok_or("no parent folder")?;
        if !self.dirs.contains_key(&dk) {
            let dir = Path::new(path).parent().ok_or("no parent folder")?.to_path_buf();
            let w = self.make_watcher(&dir)?;
            self.dirs.insert(dk, (dir, w));
        }
        self.files.insert(key, path.to_owned());
        self.publish();
        Ok(())
    }

    pub fn unwatch(&mut self, path: &str) {
        self.files.remove(&key_of(path));
        let used: HashSet<String> = self.files.values().filter_map(|p| dir_key(p)).collect();
        self.dirs.retain(|k, _| used.contains(k));
        self.publish();
    }

    /// Drops every folder watcher and creates them again (after resume the old ones may have died).
    pub fn rearm(&mut self) {
        let dirs: Vec<(String, PathBuf)> = self.dirs.iter().map(|(k, (d, _))| (k.clone(), d.clone())).collect();
        self.dirs.clear();
        for (k, d) in dirs {
            match self.make_watcher(&d) {
                Ok(w) => {
                    self.dirs.insert(k, (d, w));
                }
                Err(e) => logging::warn(&format!("watch: cannot re-arm {}: {e}", d.display())),
            }
        }
    }

    pub fn watched(&self) -> usize {
        self.files.len()
    }
}

/// The folders the Files tree shows, each with its own watcher.
pub struct DirRegistry {
    /// folder as named -> its watcher.
    dirs: HashMap<String, RecommendedWatcher>,
    pending: Pending,
}

/// Whether an event can change a folder's listing: a file's own data and metadata cannot.
fn changes_listing(kind: &EventKind) -> bool {
    use notify::event::ModifyKind;
    !matches!(kind, EventKind::Access(_) | EventKind::Modify(ModifyKind::Data(_) | ModifyKind::Metadata(_)))
}

impl DirRegistry {
    pub fn new(pending: Pending) -> Self {
        DirRegistry { dirs: HashMap::new(), pending }
    }

    fn make_watcher(&self, dir: &str) -> Result<RecommendedWatcher, String> {
        let pending = self.pending.clone();
        let name = dir.to_owned();
        let mut w = notify::recommended_watcher(move |res: notify::Result<notify::Event>| match res {
            Ok(ev) if changes_listing(&ev.kind) => {
                // The first event starts the wait and later ones do not extend it: a file that is written all the time
                // must not hold the report back for ever.
                let mut p = pending.lock().unwrap_or_else(|e| e.into_inner());
                p.entry(name.clone()).or_insert_with(|| (name.clone(), Instant::now()));
            }
            Ok(_) => {}
            Err(e) => logging::warn(&format!("watch error: {e}")),
        })
        .map_err(|e| e.to_string())?;
        w.watch(Path::new(dir), RecursiveMode::NonRecursive).map_err(|e| e.to_string())?;
        Ok(w)
    }

    /// Watches exactly these folders. One that cannot be watched is logged and left out.
    pub fn set(&mut self, dirs: &[String]) {
        self.dirs.retain(|d, _| dirs.contains(d));
        for d in dirs {
            if self.dirs.contains_key(d) {
                continue;
            }
            match self.make_watcher(d) {
                Ok(w) => {
                    self.dirs.insert(d.clone(), w);
                }
                Err(e) => logging::warn(&format!("watch: cannot watch folder {d}: {e}")),
            }
        }
    }

    /// Drops every watcher and creates them again (resume from sleep).
    pub fn rearm(&mut self) {
        let dirs: Vec<String> = self.dirs.drain().map(|(d, _)| d).collect();
        self.set(&dirs);
    }
}

static DIR_REGISTRY: OnceLock<Mutex<DirRegistry>> = OnceLock::new();
static DIR_PENDING: OnceLock<Pending> = OnceLock::new();

fn dir_pending() -> &'static Pending {
    DIR_PENDING.get_or_init(Default::default)
}

fn dir_registry() -> &'static Mutex<DirRegistry> {
    DIR_REGISTRY.get_or_init(|| Mutex::new(DirRegistry::new(dir_pending().clone())))
}

static REGISTRY: OnceLock<Mutex<Registry>> = OnceLock::new();
static PENDING: OnceLock<Pending> = OnceLock::new();
/// Test hook: events are swallowed (a watcher that "missed" a change while the machine slept).
static PAUSED: AtomicBool = AtomicBool::new(false);

fn pending() -> &'static Pending {
    PENDING.get_or_init(Default::default)
}

fn registry() -> &'static Mutex<Registry> {
    REGISTRY.get_or_init(|| Mutex::new(Registry::new(pending().clone())))
}

/// Takes the paths whose last event is at least `delay` old.
pub fn take_due(pending: &Pending, now: Instant, delay: Duration) -> Vec<String> {
    let mut p = pending.lock().unwrap_or_else(|e| e.into_inner());
    let due: Vec<String> = p.iter().filter(|(_, (_, t))| now.duration_since(*t) >= delay).map(|(k, _)| k.clone()).collect();
    due.into_iter().filter_map(|k| p.remove(&k).map(|(path, _)| path)).collect()
}

fn start_debouncer(app: AppHandle) {
    static STARTED: AtomicBool = AtomicBool::new(false);
    if STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(50));
        for path in take_due(pending(), Instant::now(), DEBOUNCE) {
            if PAUSED.load(Ordering::SeqCst) {
                continue;
            }
            let payload = match files::mtime_of(Path::new(&path)) {
                Ok(mtime) => json!({ "type": "changed", "path": path, "mtime": mtime }),
                Err(_) => json!({ "type": "removed", "path": path }),
            };
            let _ = app.emit("file-event", payload);
        }
        for path in take_due(dir_pending(), Instant::now(), DEBOUNCE) {
            if !PAUSED.load(Ordering::SeqCst) {
                let _ = app.emit("dir-event", json!({ "path": path }));
            }
        }
    });
}

/// Watches the folder of `path`; events for this one file are reported.
#[tauri::command]
pub fn watch_file(app: AppHandle, path: String) -> Result<(), String> {
    start_debouncer(app);
    let r = registry().lock().unwrap_or_else(|e| e.into_inner()).watch(&path);
    if let Err(e) = &r {
        logging::warn(&format!("watch: cannot watch {path}: {e}"));
    }
    r
}

#[tauri::command]
pub fn unwatch_file(path: String) {
    registry().lock().unwrap_or_else(|e| e.into_inner()).unwatch(&path);
}

/// Watches exactly these folders for the Files tree (an empty list stops it). Off the main thread, like `list_dir`.
#[tauri::command(async)]
pub fn watch_dirs(app: AppHandle, paths: Vec<String>) {
    start_debouncer(app);
    dir_registry().lock().unwrap_or_else(|e| e.into_inner()).set(&paths);
}

/// Re-creates every folder watcher (resume from sleep).
#[tauri::command]
pub fn watch_rearm() {
    dir_registry().lock().unwrap_or_else(|e| e.into_inner()).rearm();
    let mut r = registry().lock().unwrap_or_else(|e| e.into_inner());
    r.rearm();
    logging::info(&format!("watch: re-armed, {} file(s)", r.watched()));
}

/// Test mode only: while paused, events are dropped.
#[tauri::command]
pub fn test_pause_watcher(paused: bool) {
    PAUSED.store(paused, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn wait_for(pending: &Pending, key: &str) -> bool {
        for _ in 0..60 {
            if pending.lock().unwrap().contains_key(key) {
                return true;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        false
    }

    #[test]
    fn keys_ignore_case_and_slash_direction() {
        assert_eq!(key_of("C:/Docs/A.md"), key_of(r"c:\docs\a.MD"));
    }

    #[test]
    fn due_paths_wait_for_the_debounce_time() {
        let p: Pending = Default::default();
        let t0 = Instant::now();
        p.lock().unwrap().insert("a".into(), ("A".into(), t0));
        assert!(take_due(&p, t0 + Duration::from_millis(100), DEBOUNCE).is_empty());
        // A newer event for the same path pushes the report back.
        p.lock().unwrap().insert("a".into(), ("A".into(), t0 + Duration::from_millis(150)));
        assert!(take_due(&p, t0 + Duration::from_millis(250), DEBOUNCE).is_empty());
        assert_eq!(take_due(&p, t0 + Duration::from_millis(400), DEBOUNCE), vec!["A".to_string()]);
        assert!(p.lock().unwrap().is_empty());
    }

    #[test]
    fn a_write_and_a_temp_file_rename_are_seen_and_other_files_are_not() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("Note.md");
        let other = dir.path().join("other.md");
        fs::write(&target, "one").unwrap();
        let pending: Pending = Default::default();
        let mut reg = Registry::new(pending.clone());
        reg.watch(&target.to_string_lossy()).unwrap();
        fs::write(&other, "x").unwrap();
        fs::write(&target, "two").unwrap();
        assert!(wait_for(&pending, &key_of(&target.to_string_lossy())), "plain write not seen");
        assert!(!pending.lock().unwrap().contains_key(&key_of(&other.to_string_lossy())), "unwatched file reported");
        pending.lock().unwrap().clear();
        // Another editor's way of saving: temp file, then rename over the target.
        let tmp = dir.path().join("Note.md.tmp");
        fs::write(&tmp, "three").unwrap();
        fs::rename(&tmp, &target).unwrap();
        assert!(wait_for(&pending, &key_of(&target.to_string_lossy())), "rename over the file not seen");
        pending.lock().unwrap().clear();
        fs::remove_file(&target).unwrap();
        assert!(wait_for(&pending, &key_of(&target.to_string_lossy())), "delete not seen");
    }

    #[test]
    fn the_folder_is_unwatched_with_its_last_file() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.md");
        let b = dir.path().join("b.md");
        fs::write(&a, "").unwrap();
        fs::write(&b, "").unwrap();
        let mut reg = Registry::new(Default::default());
        reg.watch(&a.to_string_lossy()).unwrap();
        reg.watch(&b.to_string_lossy()).unwrap();
        assert_eq!(reg.dirs.len(), 1);
        reg.unwatch(&a.to_string_lossy());
        assert_eq!(reg.dirs.len(), 1);
        reg.unwatch(&b.to_string_lossy());
        assert_eq!(reg.dirs.len(), 0);
        assert_eq!(reg.watched(), 0);
    }

    #[test]
    fn rearm_keeps_watching() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.md");
        fs::write(&a, "").unwrap();
        let pending: Pending = Default::default();
        let mut reg = Registry::new(pending.clone());
        reg.watch(&a.to_string_lossy()).unwrap();
        reg.rearm();
        fs::write(&a, "changed").unwrap();
        assert!(wait_for(&pending, &key_of(&a.to_string_lossy())));
    }

    #[test]
    fn a_watched_folder_reports_new_renamed_and_deleted_entries() {
        let dir = tempfile::tempdir().unwrap();
        let name = dir.path().to_string_lossy().into_owned();
        let pending: Pending = Default::default();
        let mut reg = DirRegistry::new(pending.clone());
        reg.set(&[name.clone()]);
        let file = dir.path().join("new.md");
        fs::write(&file, "x").unwrap();
        assert!(wait_for(&pending, &name), "new file not seen");
        std::thread::sleep(Duration::from_millis(300)); // late events of the step before
        pending.lock().unwrap().clear();
        let renamed = dir.path().join("renamed.md");
        fs::rename(&file, &renamed).unwrap();
        assert!(wait_for(&pending, &name), "rename not seen");
        std::thread::sleep(Duration::from_millis(300));
        pending.lock().unwrap().clear();
        reg.rearm();
        fs::remove_file(&renamed).unwrap();
        assert!(wait_for(&pending, &name), "delete not seen after a re-arm");
    }

    #[test]
    fn the_watched_folders_are_exactly_the_ones_named_last() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let (a, b) = (a.path().to_string_lossy().into_owned(), b.path().to_string_lossy().into_owned());
        let mut reg = DirRegistry::new(Default::default());
        reg.set(&[a.clone(), "/no/such/folder".into()]);
        assert_eq!(reg.dirs.keys().collect::<Vec<_>>(), [&a]);
        reg.set(&[b.clone()]);
        assert_eq!(reg.dirs.keys().collect::<Vec<_>>(), [&b]);
        reg.set(&[]);
        assert!(reg.dirs.is_empty());
    }

    #[test]
    fn writing_to_a_file_does_not_change_the_listing() {
        use notify::event::{CreateKind, DataChange, ModifyKind, RemoveKind, RenameMode};
        assert!(!changes_listing(&EventKind::Modify(ModifyKind::Data(DataChange::Content))));
        assert!(changes_listing(&EventKind::Modify(ModifyKind::Name(RenameMode::Any))));
        assert!(changes_listing(&EventKind::Create(CreateKind::File)));
        assert!(changes_listing(&EventKind::Remove(RemoveKind::Any)));
    }
}

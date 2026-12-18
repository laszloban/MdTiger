//! Export to PDF (FR-EXPORT-04, S11): WebView2's `PrintToPdf` on the main webview, with no print dialog. The page is
//! laid out with print media (the print stylesheet), so the window on screen does not change.

use serde::Deserialize;

use crate::logging;

#[derive(Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PdfOptions {
    /// "A4" or "Letter".
    pub page_size: String,
    /// All four margins, in millimetres.
    pub margins_mm: f64,
    /// "portrait" or "landscape".
    pub orientation: String,
}

const MM_PER_INCH: f64 = 25.4;

/// Paper size in inches (width, height) in portrait.
pub fn paper_inches(page_size: &str) -> (f64, f64) {
    match page_size {
        "Letter" => (8.5, 11.0),
        _ => (210.0 / MM_PER_INCH, 297.0 / MM_PER_INCH),
    }
}

/// Margins are kept within what a page can hold: 0 to 50 mm.
pub fn margin_inches(mm: f64) -> f64 {
    if mm.is_finite() { mm.clamp(0.0, 50.0) / MM_PER_INCH } else { 15.0 / MM_PER_INCH }
}

/// Native Save dialog for the PDF: `default_name` in `dir` (the document's folder, the last used one, else Documents).
#[tauri::command]
pub async fn pick_pdf_path(app: tauri::AppHandle, window: tauri::WebviewWindow, default_name: String, dir: Option<String>) -> Option<String> {
    use tauri::Manager;
    use tauri_plugin_dialog::DialogExt;
    let start = dir
        .map(std::path::PathBuf::from)
        .filter(|p| p.is_dir())
        .or_else(|| app.path().document_dir().ok());
    let mut dialog = app.dialog().file().set_parent(&window).set_file_name(default_name).add_filter("PDF", &["pdf"]);
    if let Some(d) = start {
        dialog = dialog.set_directory(d);
    }
    dialog.blocking_save_file().and_then(|p| p.into_path().ok()).map(|p| p.to_string_lossy().into_owned())
}

/// Writes the page as a PDF to `path`. Errors are a message for the status hint (a locked file, a folder that is not writable).
#[tauri::command]
pub async fn export_pdf(window: tauri::WebviewWindow, path: String, options: PdfOptions) -> Result<(), String> {
    logging::info(&format!("export pdf: {path} ({} {}, margins {} mm)", options.page_size, options.orientation, options.margins_mm));
    // A file that cannot be replaced is found out here, with a clear message: PrintToPdf only reports "failed".
    let existed = std::path::Path::new(&path).exists();
    if let Err(e) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        return Err(describe_io(&e));
    }
    let (tx, rx) = std::sync::mpsc::channel::<Result<(), String>>();
    let tx_start = tx.clone();
    let opts = options.clone();
    let target = path.clone();
    window
        .with_webview(move |wv| {
            if let Err(e) = start_print(&wv, &target, &opts, tx.clone()) {
                let _ = tx_start.send(Err(e));
            }
        })
        .map_err(|e| e.to_string())?;
    let result = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(std::time::Duration::from_secs(120)))
        .await
        .map_err(|e| e.to_string())?;
    match result {
        Ok(Ok(())) => {
            logging::info(&format!("export pdf done: {path}"));
            Ok(())
        }
        Ok(Err(e)) => {
            logging::warn(&format!("export pdf failed: {path}: {e}"));
            if !existed {
                let _ = std::fs::remove_file(&path); // the empty file of the check above
            }
            Err(e)
        }
        Err(_) => {
            logging::warn("export pdf: no answer from WebView2 in 120 s");
            Err("WebView2 did not finish the PDF".to_string())
        }
    }
}

fn describe_io(e: &std::io::Error) -> String {
    match e.kind() {
        std::io::ErrorKind::PermissionDenied => "the file is in use or the folder is not writable".to_string(),
        std::io::ErrorKind::NotFound => "the folder does not exist".to_string(),
        _ => e.to_string(),
    }
}

#[cfg(windows)]
fn start_print(wv: &tauri::webview::PlatformWebview, path: &str, o: &PdfOptions, tx: std::sync::mpsc::Sender<Result<(), String>>) -> Result<(), String> {
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use webview2_com::PrintToPdfCompletedHandler;
    use windows_core::{Interface, HSTRING};

    unsafe {
        let core = wv.controller().CoreWebView2().map_err(|e| format!("no CoreWebView2: {e}"))?;
        let core7: ICoreWebView2_7 = core.cast().map_err(|e| format!("PrintToPdf needs a newer WebView2 runtime: {e}"))?;
        let core2: ICoreWebView2_2 = core.cast().map_err(|e| e.to_string())?;
        let env6: ICoreWebView2Environment6 = core2.Environment().map_err(|e| e.to_string())?.cast().map_err(|e| format!("PrintToPdf needs a newer WebView2 runtime: {e}"))?;
        let settings = env6.CreatePrintSettings().map_err(|e| e.to_string())?;
        let (w, h) = paper_inches(&o.page_size);
        let m = margin_inches(o.margins_mm);
        let landscape = o.orientation == "landscape";
        settings.SetOrientation(if landscape { COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE } else { COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT }).map_err(|e| e.to_string())?;
        settings.SetPageWidth(w).map_err(|e| e.to_string())?;
        settings.SetPageHeight(h).map_err(|e| e.to_string())?;
        for r in [settings.SetMarginTop(m), settings.SetMarginBottom(m), settings.SetMarginLeft(m), settings.SetMarginRight(m)] {
            r.map_err(|e| e.to_string())?;
        }
        settings.SetShouldPrintBackgrounds(true).map_err(|e| e.to_string())?;
        settings.SetShouldPrintHeaderAndFooter(false).map_err(|e| e.to_string())?;
        settings.SetShouldPrintSelectionOnly(false).map_err(|e| e.to_string())?;
        // The page behind the margins is painted with the webview's default background colour, which is the dark theme's
        // colour in the dark theme: white for the PDF, and back afterwards. The page covers the window on screen, so
        // nothing shows.
        let controller2: Option<ICoreWebView2Controller2> = wv.controller().cast().ok();
        let saved = controller2.as_ref().and_then(|c| {
            let mut old = COREWEBVIEW2_COLOR::default();
            c.DefaultBackgroundColor(&mut old).ok()?;
            c.SetDefaultBackgroundColor(COREWEBVIEW2_COLOR { A: 255, R: 255, G: 255, B: 255 }).ok()?;
            Some(old)
        });
        let restore = move || {
            if let (Some(c), Some(old)) = (&controller2, saved) {
                let _ = c.SetDefaultBackgroundColor(old);
            }
        };
        let restore_on_error = restore.clone();
        let handler = PrintToPdfCompletedHandler::create(Box::new(move |hr, ok| {
            restore();
            let _ = tx.send(match hr {
                Ok(()) if ok => Ok(()),
                Ok(()) => Err("WebView2 could not write the file".to_string()),
                Err(e) => Err(format!("WebView2 could not write the file: {e}")),
            });
            Ok(())
        }));
        let result = core7.PrintToPdf(&HSTRING::from(path), &settings, &handler).map_err(|e| format!("PrintToPdf: {e}"));
        if result.is_err() {
            restore_on_error();
        }
        result
    }
}

#[cfg(not(windows))]
fn start_print(_wv: &tauri::webview::PlatformWebview, _path: &str, _o: &PdfOptions, _tx: std::sync::mpsc::Sender<Result<(), String>>) -> Result<(), String> {
    Err("PDF export needs Windows".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paper_sizes() {
        let (w, h) = paper_inches("A4");
        assert!((w - 8.2677).abs() < 0.001 && (h - 11.6929).abs() < 0.001);
        assert_eq!(paper_inches("Letter"), (8.5, 11.0));
        assert_eq!(paper_inches("whatever"), paper_inches("A4"));
    }

    #[test]
    fn margins_are_clamped() {
        assert!((margin_inches(25.4) - 1.0).abs() < 1e-9);
        assert_eq!(margin_inches(-3.0), 0.0);
        assert!((margin_inches(500.0) - 50.0 / 25.4).abs() < 1e-9);
        assert!((margin_inches(f64::NAN) - 15.0 / 25.4).abs() < 1e-9);
    }

    #[test]
    fn options_come_in_camel_case() {
        let o: PdfOptions = serde_json::from_str(r#"{"pageSize":"Letter","marginsMm":10,"orientation":"landscape"}"#).unwrap();
        assert_eq!(o, PdfOptions { page_size: "Letter".into(), margins_mm: 10.0, orientation: "landscape".into() });
    }
}

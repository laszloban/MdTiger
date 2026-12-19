; MdTiger installer additions (S12). Included by Tauri's NSIS template.
;
; The template already writes the ProgId (MdTiger.md, the same value as `system::PROG_ID`) for .md and .markdown, with
; the open command, and removes it again on uninstall. This file adds what it lacks:
;   - the document icon (the template points the ProgId at the exe's own icon),
;   - the "Open with" entries and the registered-application capabilities, so Windows lists MdTiger under
;     Default apps and S09's "Make default..." button finds it,
;   - on uninstall: removal of those, and of the settings when the user asked for it.
; Registering never makes MdTiger the default app: Windows does not allow that silently.

; The template remembers the previous class of the extension so that uninstall can restore it; on an upgrade over an
; existing install that "previous" class is MdTiger.md itself, and uninstall would put it back. Forget such a backup.
!macro MdTigerFixBackup EXT
  ReadRegStr $R1 HKCU "Software\Classes\.${EXT}" "MdTiger.md_backup"
  ${If} $R1 == "MdTiger.md"
    WriteRegStr HKCU "Software\Classes\.${EXT}" "MdTiger.md_backup" ""
  ${EndIf}
!macroend

!macro MdTigerForget EXT
  ReadRegStr $R1 HKCU "Software\Classes\.${EXT}" ""
  ${If} $R1 == "MdTiger.md"
  ${OrIf} $R1 == ""
    DeleteRegValue HKCU "Software\Classes\.${EXT}" ""
  ${EndIf}
  DeleteRegValue HKCU "Software\Classes\.${EXT}" "MdTiger.md_backup"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro MdTigerFixBackup "md"
  !insertmacro MdTigerFixBackup "markdown"
  WriteRegStr HKCU "Software\Classes\MdTiger.md\DefaultIcon" "" "$INSTDIR\document.ico"
  WriteRegStr HKCU "Software\Classes\.md\OpenWithProgids" "MdTiger.md" ""
  WriteRegStr HKCU "Software\Classes\.markdown\OpenWithProgids" "MdTiger.md" ""
  WriteRegStr HKCU "Software\MdTiger\Capabilities" "ApplicationName" "MdTiger"
  WriteRegStr HKCU "Software\MdTiger\Capabilities" "ApplicationDescription" "A fast Markdown viewer and editor"
  WriteRegStr HKCU "Software\MdTiger\Capabilities\FileAssociations" ".md" "MdTiger.md"
  WriteRegStr HKCU "Software\MdTiger\Capabilities\FileAssociations" ".markdown" "MdTiger.md"
  WriteRegStr HKCU "Software\RegisteredApplications" "MdTiger" "Software\MdTiger\Capabilities"
  ; Explorer shows the new icon and handler without waiting for a restart.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    !insertmacro MdTigerForget "md"
    !insertmacro MdTigerForget "markdown"
    DeleteRegValue HKCU "Software\Classes\.md\OpenWithProgids" "MdTiger.md"
    DeleteRegValue HKCU "Software\Classes\.markdown\OpenWithProgids" "MdTiger.md"
    DeleteRegKey /ifempty HKCU "Software\Classes\.md\OpenWithProgids"
    DeleteRegKey /ifempty HKCU "Software\Classes\.markdown\OpenWithProgids"
    DeleteRegKey /ifempty HKCU "Software\Classes\.md"
    DeleteRegKey /ifempty HKCU "Software\Classes\.markdown"
    DeleteRegValue HKCU "Software\RegisteredApplications" "MdTiger"
    DeleteRegKey HKCU "Software\MdTiger"
    Delete "$INSTDIR\document.ico"
    ; Settings, styles, drafts and logs stay unless the "Also remove settings" box was ticked, or /DELETEAPPDATA was
    ; given (the silent uninstall has no box).
    ClearErrors
    ${GetOptions} $CMDLINE "/DELETEAPPDATA" $R0
    ${IfNot} ${Errors}
      StrCpy $DeleteAppDataCheckboxState 1
    ${EndIf}
    ${If} $DeleteAppDataCheckboxState = 1
      SetShellVarContext current
      RmDir /r "$APPDATA\MdTiger"
      RmDir /r "$LOCALAPPDATA\MdTiger"
    ${EndIf}
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ${EndIf}
!macroend

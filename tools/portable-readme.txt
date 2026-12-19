MdTiger - portable
==================

MdTiger is a fast Markdown viewer and editor for Windows.

Run mdtiger.exe. Nothing is installed and no admin rights are needed.

Where your data lives
---------------------
The file "portable.flag" next to mdtiger.exe switches MdTiger to portable mode:
settings, styles, drafts, logs and the web view data are kept in the "data"
folder next to the exe, and nothing is written to %APPDATA% or %LOCALAPPDATA%.
Copy the whole folder (for example to a USB stick) and the settings go with it.
Delete portable.flag to use the normal profile folders instead.

Requirements
------------
Windows 10 or 11 (64-bit) with the Microsoft Edge WebView2 Runtime. Windows 11
and current Windows 10 have it. If MdTiger does not start, install the runtime:
https://developer.microsoft.com/microsoft-edge/webview2/

File associations
-----------------
The portable copy does not register itself for .md files. Use "Open with" in
Explorer, or install MdTiger with the installer instead.

Unsigned download
-----------------
The program is not code-signed yet. If Windows SmartScreen warns, choose
"More info" and then "Run anyway".

Project, licence and source: https://github.com/laszloban/MdTiger (MIT licence)

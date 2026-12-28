# electron-builder 26 misses a process that is alone in the folder of Hive: in PowerShell 5.1 a single
# result has no Count (electron-builder#10454). That is the PTY host, which stays for 30 seconds after
# Hive closes without terminals. It keeps Hive.exe in use, and the update ends with "Failed to uninstall
# old application files: 2". This can go once electron-builder has the fix.
!include "getProcessInfo.nsh"
Var pid

!macro customCheckAppRunning
  !insertmacro IS_POWERSHELL_AVAILABLE
  # Hive itself is always several processes, so this still finds it and asks before it closes it.
  !insertmacro _CHECK_APP_RUNNING
  ${if} $IsPowerShellAvailable == 0
    Push $0
    # Not this program, which can be the uninstaller in that same folder.
    nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -C "Get-CimInstance -ClassName Win32_Process | ? {$$_.Path -and $$_.Path.StartsWith('$INSTDIR\', 'CurrentCultureIgnoreCase') -and $$_.Path -ne '$EXEPATH'} | % { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue; Wait-Process -Id $$_.ProcessId -Timeout 5 -ErrorAction SilentlyContinue }"`
    Pop $0
    Pop $0
  ${endIf}
!macroend

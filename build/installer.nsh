# electron-builder looks for running copies with PowerShell, about a dozen times in one update. Each takes
# over a second on some computers, and all that time nothing says that Hive is being updated: the user
# opened it again, and the installer closed it. It also misses a process that is alone in the folder of
# Hive (electron-builder#10454), such as the PTY host. So this asks Windows directly.
!include "getProcessInfo.nsh"
Var pid

# This file is read before the definitions of electron-builder, and this macro after them.
!macro customHeader
  !ifdef BUILD_UNINSTALLER
    !define HIVE_UN "un."
  !else
    !define HIVE_UN ""
  !endif

  # Takes 1 to end what runs from the folder of Hive, or 0 to only count it. Gives back how many there were.
  Function ${HIVE_UN}hiveProcesses
    Exch $R0
    Push $R1
    Push $R2
    Push $R3
    Push $R4
    Push $R5
    Push $R6
    Push $R7
    Push $R8
    StrCpy $R8 0
    StrLen $R6 "$INSTDIR\"
    System::Call 'kernel32::CreateToolhelp32Snapshot(i 2, i 0) p.R1'
    # PROCESSENTRY32W as a 32-bit program sees it, which starts with its own size. The process id is at 8.
    System::Call '*(i 556, &i552) p.R2'
    System::Call 'kernel32::Process32FirstW(p R1, p R2) i.R3'
    ${DoWhile} $R3 <> 0
      System::Call '*$R2(i, i, i.R4)'
      # To read its path, end it and wait for it.
      System::Call 'kernel32::OpenProcess(i 0x101001, i 0, i R4) p.R4'
      ${If} $R4 <> 0
        StrCpy $R5 ""
        System::Call 'kernel32::QueryFullProcessImageNameW(p R4, i 0, w.R5, *i ${NSIS_MAX_STRLEN}) i.R3'
        StrCpy $R7 $R5 $R6
        # Not this program, which can be the uninstaller in that same folder.
        ${If} $R3 <> 0
        ${AndIf} $R7 == "$INSTDIR\"
        ${AndIf} $R5 != $EXEPATH
          IntOp $R8 $R8 + 1
          ${If} $R0 = 1
            System::Call 'kernel32::TerminateProcess(p R4, i 1)'
            System::Call 'kernel32::WaitForSingleObject(p R4, i 5000)'
          ${EndIf}
        ${EndIf}
        System::Call 'kernel32::CloseHandle(p R4)'
      ${EndIf}
      System::Call 'kernel32::Process32NextW(p R1, p R2) i.R3'
    ${Loop}
    System::Free $R2
    System::Call 'kernel32::CloseHandle(p R1)'
    StrCpy $R0 $R8
    Pop $R8
    Pop $R7
    Pop $R6
    Pop $R5
    Pop $R4
    Pop $R3
    Pop $R2
    Pop $R1
    Exch $R0
  FunctionEnd

  Function ${HIVE_UN}closeHive
    ${If} ${isUpdated}
      # Hive started this and is closing. Let it save its files.
      ${GetProcessInfo} 0 $pid $1 $2 $3 $4
      StrCpy $5 $1
      ${GetProcessInfo} $5 $1 $2 $3 $4 $6
      ${If} $4 == "${APP_EXECUTABLE_FILENAME}"
        System::Call 'kernel32::OpenProcess(i 0x100000, i 0, i r5) p.r1'
        ${If} $1 <> 0
          System::Call 'kernel32::WaitForSingleObject(p r1, i 5000)'
          System::Call 'kernel32::CloseHandle(p r1)'
        ${EndIf}
      ${EndIf}
    ${Else}
      Push 0
      Call ${HIVE_UN}hiveProcesses
      Pop $1
      ${If} $1 <> 0
        MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK close
        Quit
      ${EndIf}
    ${EndIf}
    close:
    StrCpy $2 0
    ${Do}
      Push 1
      Call ${HIVE_UN}hiveProcesses
      Pop $1
      ${If} $1 = 0
        Return
      ${EndIf}
      IntOp $2 $2 + 1
    ${LoopUntil} $2 > 5
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY close
    Quit
  FunctionEnd
!macroend

!macro customCheckAppRunning
  !ifndef BUILD_UNINSTALLER
    # The update has no window of its own, and Hive is gone until it ends.
    ${If} ${Silent}
    ${AndIf} ${isUpdated}
      Banner::show "Updating Hive. It opens again by itself."
    ${EndIf}
  !endif
  Call ${HIVE_UN}closeHive
!macroend

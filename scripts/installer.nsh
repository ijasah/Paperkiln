; Adds a "You need these" page to the Windows installer.
; It lists the programs Paperkiln depends on, and installs the missing ones with WinGet when they
; are ticked. Silent installs and in-app upgrades skip it, so they never install anything else.

!ifndef BUILD_UNINSTALLER
  !include nsDialogs.nsh
  !include LogicLib.nsh

  Var hasLatex
  Var hasGnuplot
  Var wingetExe
  Var latexBox
  Var gnuplotBox
  Var wantLatex
  Var wantGnuplot
  Var missingNames
!endif

; One program: a checkbox with its description underneath.
!macro dependencyRow BOX INSTALLED NAME DETAIL TOP TEXTTOP
  ${NSD_CreateCheckbox} 0 ${TOP}u 100% 11u "${NAME}"
  Pop ${BOX}
  SendMessage ${BOX} ${WM_SETFONT} $R9 0
  ${If} ${INSTALLED} == "1"
    ${NSD_SetText} ${BOX} "${NAME} (already installed)"
    ${NSD_Check} ${BOX}
    EnableWindow ${BOX} 0
  ${ElseIf} $wingetExe == ""
    EnableWindow ${BOX} 0
  ${Else}
    ${NSD_Check} ${BOX}
  ${EndIf}
  ${NSD_CreateLabel} 12u ${TEXTTOP}u 280u 18u "${DETAIL}"
  Pop $0
!macroend

!macro customPageAfterChangeDir
  Page custom dependenciesPage dependenciesLeave

  ; These folders come from the environment because NSIS's own constants change meaning for all-user installs.
  Function findDependencies
    StrCpy $hasLatex "0"
    StrCpy $hasGnuplot "0"
    StrCpy $wingetExe ""
    ReadEnvStr $R1 "LOCALAPPDATA"
    ReadEnvStr $R2 "ProgramW6432"
    ReadEnvStr $R3 "SystemDrive"

    SearchPath $R0 "pdflatex.exe"
    ${If} $R0 != ""
    ${OrIf} ${FileExists} "$R1\Programs\MiKTeX\miktex\bin\x64\pdflatex.exe"
    ${OrIf} ${FileExists} "$R2\MiKTeX\miktex\bin\x64\pdflatex.exe"
      StrCpy $hasLatex "1"
    ${EndIf}
    FindFirst $R4 $R5 "$R3\texlive\20*"
    ${DoWhile} $R5 != ""
      ${If} ${FileExists} "$R3\texlive\$R5\bin\windows\pdflatex.exe"
      ${OrIf} ${FileExists} "$R3\texlive\$R5\bin\win32\pdflatex.exe"
        StrCpy $hasLatex "1"
      ${EndIf}
      FindNext $R4 $R5
    ${Loop}
    FindClose $R4

    SearchPath $R0 "gnuplot.exe"
    ${If} $R0 != ""
    ${OrIf} ${FileExists} "$R2\gnuplot\bin\gnuplot.exe"
    ${OrIf} ${FileExists} "$R1\Programs\gnuplot\bin\gnuplot.exe"
      StrCpy $hasGnuplot "1"
    ${EndIf}

    ${If} ${FileExists} "$R1\Microsoft\WindowsApps\winget.exe"
      StrCpy $wingetExe "$R1\Microsoft\WindowsApps\winget.exe"
    ${Else}
      SearchPath $wingetExe "winget.exe"
    ${EndIf}
  FunctionEnd

  Function dependenciesPage
    ${If} ${isUpdated}
      Abort
    ${EndIf}
    Call findDependencies
    ${If} $hasLatex == "1"
    ${AndIf} $hasGnuplot == "1"
      Abort
    ${EndIf}

    !insertmacro MUI_HEADER_TEXT "You need these" "Paperkiln uses them to turn your LaTeX into a PDF."
    nsDialogs::Create 1018
    Pop $0
    CreateFont $R9 "$(^Font)" "$(^FontSize)" 700

    !insertmacro dependencyRow $latexBox $hasLatex "MiKTeX" "Makes the PDF. Paperkiln can't build a document without MiKTeX or TeX Live." 2 15
    !insertmacro dependencyRow $gnuplotBox $hasGnuplot "gnuplot" "Draws plots in documents that use gnuplot. You can leave it out if yours don't." 42 55

    ${If} $wingetExe == ""
      ${NSD_CreateLabel} 0 88u 100% 36u "This PC doesn't have WinGet, so Setup can't install them for you. After Paperkiln opens, it shows you where to get them."
    ${Else}
      ${NSD_CreateLabel} 0 88u 100% 44u "Setup downloads the ticked programs with WinGet and installs them along with Paperkiln. By continuing, you accept their own licenses. This can take several minutes, and Windows may ask for your permission."
    ${EndIf}
    Pop $0
    nsDialogs::Show
  FunctionEnd

  Function dependenciesLeave
    StrCpy $wantLatex "0"
    StrCpy $wantGnuplot "0"
    ${If} $wingetExe != ""
      ${If} $hasLatex != "1"
        ${NSD_GetState} $latexBox $0
        ${If} $0 == ${BST_CHECKED}
          StrCpy $wantLatex "1"
        ${EndIf}
      ${EndIf}
      ${If} $hasGnuplot != "1"
        ${NSD_GetState} $gnuplotBox $0
        ${If} $0 == ${BST_CHECKED}
          StrCpy $wantGnuplot "1"
        ${EndIf}
      ${EndIf}
    ${EndIf}
  FunctionEnd
!macroend

!macro installDependency NAME PACKAGE
  DetailPrint "Downloading and installing ${NAME}. This can take several minutes..."
  nsExec::Exec '"$wingetExe" install --id ${PACKAGE} --exact --source winget --silent --disable-interactivity --accept-source-agreements --accept-package-agreements'
  Pop $0
!macroend

!macro customInstall
  ${If} $wantLatex == "1"
  ${OrIf} $wantGnuplot == "1"
    SetDetailsPrint both
    ; WinGet gives no usable percentage here, so show a moving bar instead of a stuck one.
    FindWindow $1 "#32770" "" $HWNDPARENT
    GetDlgItem $2 $1 1004
    System::Call 'user32::GetWindowLong(p r2, i -16) i .r3'
    IntOp $3 $3 | 8
    System::Call 'user32::SetWindowLong(p r2, i -16, i r3)'
    SendMessage $2 0x40A 1 30

    ${If} $wantLatex == "1"
      !insertmacro installDependency "MiKTeX" "MiKTeX.MiKTeX"
    ${EndIf}
    ${If} $wantGnuplot == "1"
      !insertmacro installDependency "gnuplot" "gnuplot.gnuplot"
    ${EndIf}

    SendMessage $2 0x40A 0 0
    IntOp $3 $3 ^ 8
    System::Call 'user32::SetWindowLong(p r2, i -16, i r3)'

    ; Look for the programs themselves: WinGet's exit code also covers harmless cases.
    Call findDependencies
    StrCpy $missingNames ""
    ${If} $wantLatex == "1"
    ${AndIf} $hasLatex != "1"
      StrCpy $missingNames "MiKTeX"
    ${EndIf}
    ${If} $wantGnuplot == "1"
    ${AndIf} $hasGnuplot != "1"
      ${If} $missingNames == ""
        StrCpy $missingNames "gnuplot"
      ${Else}
        StrCpy $missingNames "MiKTeX and gnuplot"
      ${EndIf}
    ${EndIf}
    ${If} $missingNames != ""
      MessageBox MB_OK|MB_ICONINFORMATION "Paperkiln is installed, but $missingNames could not be installed.$\r$\n$\r$\nOpen Paperkiln and choose Check LaTeX setup from the project menu to try again."
    ${EndIf}
  ${EndIf}
!macroend

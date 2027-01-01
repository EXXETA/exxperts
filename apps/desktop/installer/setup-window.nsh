# The Windows setup's own window, in place of electron-builder's two grey ones:
# the app's picture and name, one line that says what happens, and a bar. It has
# the size and place of the app's start window (src/boot-window.ts), which comes
# right after it, and it is light or dark like the rest of the computer.
#
# electron-builder's script stays as it is; everything here hangs on its hooks.
# Its order: the window is made (setupWindowMade), the page is shown
# (setupPageShown), the install section shows its banner, and asks
# customCheckAppRunning, where the banner goes and this window appears; at its
# end it asks customInstall. Silent installs show none of it.
#
# The pictures come from scripts/generate-installer-art.mts, one for each size
# Windows draws at, so nothing is stretched.

ManifestDPIAware true

# Setting customCheckAppRunning takes these two away from electron-builder's own part.
!include "getProcessInfo.nsh"
Var pid

!ifndef BUILD_UNINSTALLER

!define MUI_CUSTOMFUNCTION_GUIINIT setupWindowMade
!define MUI_PAGE_CUSTOMFUNCTION_SHOW setupPageShown

# Where things stand, in pixels of a screen at 100 %.
!define SETUP_WIDTH 440
!define SETUP_HEIGHT 330
!define SETUP_LINE_TOP 226
!define SETUP_BAR_TOP 260
!define SETUP_BAR_WIDTH 208
!define SETUP_BAR_HEIGHT 4
!define SETUP_NOTE_TOP 280

!macro setupScaled VAR PIXELS
  IntOp ${VAR} ${PIXELS} * $setupDpi
  IntOp ${VAR} ${VAR} / 96
!macroend
!define SetupScaled "!insertmacro setupScaled"

!macro setupPicture THEME SCALE
  File "/oname=$PLUGINSDIR\setup.bmp" "${BUILD_RESOURCES_DIR}\setup\${THEME}-${SCALE}.bmp"
  File "/oname=$PLUGINSDIR\setup.avi" "${BUILD_RESOURCES_DIR}\setup\${THEME}-${SCALE}.avi"
!macroend

# The picture above the words and the film of the bar, nearest in size but not smaller than the screen asks for.
!macro setupPictures THEME
  ${If} $setupDpi <= 96
    !insertmacro setupPicture ${THEME} 100
  ${ElseIf} $setupDpi <= 120
    !insertmacro setupPicture ${THEME} 125
  ${ElseIf} $setupDpi <= 144
    !insertmacro setupPicture ${THEME} 150
  ${ElseIf} $setupDpi <= 168
    !insertmacro setupPicture ${THEME} 175
  ${ElseIf} $setupDpi <= 192
    !insertmacro setupPicture ${THEME} 200
  ${ElseIf} $setupDpi <= 240
    !insertmacro setupPicture ${THEME} 250
  ${Else}
    !insertmacro setupPicture ${THEME} 300
  ${EndIf}
!macroend

# x, y, width, height, on the page, already scaled for the screen.
!macro setupStatic VAR STYLE X Y W H TEXT
  System::Call 'user32::CreateWindowEx(i0, t"STATIC", t"${TEXT}", i${STYLE}|0x50000000, i${X}, i${Y}, i${W}, i${H}, p$setupPage, p0, p0, p0)p.s'
  Pop ${VAR}
!macroend

# The app's colours: 01-base.css there, and src/shell-page.ts for its small windows.
!define SETUP_LIGHT_GROUND "FAFAFA"
!define SETUP_LIGHT_TEXT "171717"
!define SETUP_LIGHT_MUTED "636363"
!define SETUP_DARK_GROUND "161616"
!define SETUP_DARK_TEXT "F0F0F0"
!define SETUP_DARK_MUTED "A4A4A4"

# NSIS takes colours only as they stand here, never from a variable.
!macro setupColours CONTROL COLOUR
  ${If} $setupTheme == "dark"
    SetCtlColors ${CONTROL} ${SETUP_DARK_${COLOUR}} ${SETUP_DARK_GROUND}
  ${Else}
    SetCtlColors ${CONTROL} ${SETUP_LIGHT_${COLOUR}} ${SETUP_LIGHT_GROUND}
  ${EndIf}
!macroend

!macro setupFont CONTROL PIXELS COLOUR
  ${SetupScaled} $0 -${PIXELS} ; below zero: the height of the letters, not of the line
  System::Call 'gdi32::CreateFont(ir0, i0, i0, i0, i400, i0, i0, i0, i1, i0, i0, i5, i0, t"Segoe UI")p.r1'
  SendMessage ${CONTROL} ${WM_SETFONT} $1 1
  !insertmacro setupColours ${CONTROL} ${COLOUR}
!macroend

# Compiled only here, behind Modern UI and the languages, whose names they use.
!macro customHeader
Var setupDpi
Var setupTheme
Var setupPage
Var setupLine
Var setupNote

Function setupWindowMade
  # Unseen until the banner is gone, or two windows would flash by.
  System::Call 'user32::GetWindowLong(p$HWNDPARENT, i${GWL_EXSTYLE})i.r0'
  IntOp $0 $0 | 0x80000 ; WS_EX_LAYERED
  System::Call 'user32::SetWindowLong(p$HWNDPARENT, i${GWL_EXSTYLE}, ir0)'
  System::Call 'user32::SetLayeredWindowAttributes(p$HWNDPARENT, i0, i0, i2)'
  # No fading in and out when it is hidden and shown on the way.
  System::Call 'dwmapi::DwmSetWindowAttribute(p$HWNDPARENT, i3, *i1, i4)'

  System::Call 'user32::GetDC(p0)p.r1'
  System::Call 'gdi32::GetDeviceCaps(pr1, i88)i.s'
  Pop $setupDpi
  System::Call 'user32::ReleaseDC(p0, pr1)'
  ${If} $setupDpi < 96
    StrCpy $setupDpi 96
  ${EndIf}

  # Light or dark, as Windows' own settings say for apps.
  StrCpy $setupTheme "light"
  ClearErrors
  ReadRegDWORD $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Themes\Personalize" "AppsUseLightTheme"
  ${IfNot} ${Errors}
  ${AndIf} $0 == 0
    StrCpy $setupTheme "dark"
    # The title bar too: 20 since Windows 10 2004, 19 before.
    System::Call 'dwmapi::DwmSetWindowAttribute(p$HWNDPARENT, i19, *i1, i4)'
    System::Call 'dwmapi::DwmSetWindowAttribute(p$HWNDPARENT, i20, *i1, i4)'
  ${EndIf}
  ClearErrors
FunctionEnd

Function setupPageShown
  StrCpy $setupPage $mui.InstFilesPage

  # The window, in the middle of the screen's free part.
  ${SetupScaled} $R8 ${SETUP_WIDTH}
  ${SetupScaled} $R9 ${SETUP_HEIGHT}
  System::Call 'user32::GetWindowLong(p$HWNDPARENT, i${GWL_STYLE})i.r0'
  System::Call 'user32::GetWindowLong(p$HWNDPARENT, i${GWL_EXSTYLE})i.r1'
  System::Call '*(i0, i0, iR8, iR9)p.r2'
  System::Call 'user32::AdjustWindowRectEx(pr2, ir0, i0, ir1)'
  System::Call '*$2(i.r3, i.r4, i.r5, i.r6)'
  IntOp $5 $5 - $3
  IntOp $6 $6 - $4
  System::Call 'user32::SystemParametersInfo(i0x30, i0, pr2, i0)' ; SPI_GETWORKAREA
  System::Call '*$2(i.r3, i.r4, i.r7, i.r8)'
  System::Free $2
  IntOp $3 $3 + $7
  IntOp $3 $3 - $5
  IntOp $3 $3 / 2
  IntOp $4 $4 + $8
  IntOp $4 $4 - $6
  IntOp $4 $4 / 2
  System::Call 'user32::SetWindowPos(p$HWNDPARENT, p0, ir3, ir4, ir5, ir6, i0x14)'
  !insertmacro setupColours $HWNDPARENT TEXT

  # Nothing of the frame NSIS draws: its head, its lines, its buttons, its name at the foot.
  StrCpy $0 0
  ${Do}
    FindWindow $0 "" "" $HWNDPARENT $0
    ${If} $0 = 0
      ${ExitDo}
    ${EndIf}
    ${If} $0 <> $setupPage
      ShowWindow $0 ${SW_HIDE}
    ${EndIf}
  ${Loop}
  StrCpy $0 0
  ${Do}
    FindWindow $0 "" "" $setupPage $0
    ${If} $0 = 0
      ${ExitDo}
    ${EndIf}
    ShowWindow $0 ${SW_HIDE}
  ${Loop}
  System::Call 'user32::SetWindowPos(p$setupPage, p0, i0, i0, iR8, iR9, i0x14)'
  !insertmacro setupColours $setupPage TEXT

  # The picture with the name under it, over the whole width.
  InitPluginsDir
  ${If} $setupTheme == "dark"
    !insertmacro setupPictures dark
  ${Else}
    !insertmacro setupPictures light
  ${EndIf}
  !insertmacro setupStatic $R0 0x4E 0 0 0 0 "exxperts" ; SS_BITMAP | SS_REALSIZECONTROL
  ${SetupScaled} $R1 ${SETUP_LINE_TOP}
  IntOp $R1 $R1 - 1
  System::Call 'user32::SetWindowPos(p$R0, p0, i0, i0, iR8, iR1, i0x14)'
  System::Call 'user32::LoadImage(p0, t"$PLUGINSDIR\setup.bmp", i0, iR8, iR1, i0x10)p.r1'
  SendMessage $R0 0x172 0 $1 ; STM_SETIMAGE

  # What happens, in the person's language where the app speaks it, else in electron-builder's words.
  StrCpy $R6 "$(installing)"
  StrCpy $R7 ""
  ${If} ${isUpdated}
    ${Select} $LANGUAGE
      ${Case} ${LANG_ENGLISH}
        StrCpy $R6 "Updating to ${VERSION}"
        StrCpy $R7 "Your rooms stay as they are."
      ${Case} ${LANG_GERMAN}
        StrCpy $R6 "Wird auf ${VERSION} aktualisiert"
        StrCpy $R7 "Deine Räume bleiben, wie sie sind."
      ${Case} ${LANG_FRENCH}
        StrCpy $R6 "Mise à jour vers la version ${VERSION}"
        StrCpy $R7 "Vos salons restent tels quels."
      ${Case} ${LANG_SPANISHINTERNATIONAL}
        StrCpy $R6 "Actualizando a la versión ${VERSION}"
        StrCpy $R7 "Tus salas se quedan como están."
      ${Case} ${LANG_ITALIAN}
        StrCpy $R6 "Aggiornamento alla versione ${VERSION}"
        StrCpy $R7 "Le tue stanze restano come sono."
    ${EndSelect}
  ${Else}
    ${Select} $LANGUAGE
      ${Case} ${LANG_ENGLISH}
        StrCpy $R6 "Installing"
        StrCpy $R7 "It opens by itself when it's done."
      ${Case} ${LANG_GERMAN}
        StrCpy $R6 "Wird installiert"
        StrCpy $R7 "Es öffnet sich von selbst, sobald es fertig ist."
      ${Case} ${LANG_FRENCH}
        StrCpy $R6 "Installation en cours"
        StrCpy $R7 "L'application s'ouvrira toute seule à la fin."
      ${Case} ${LANG_SPANISHINTERNATIONAL}
        StrCpy $R6 "Instalando"
        StrCpy $R7 "Se abrirá sola cuando termine."
      ${Case} ${LANG_ITALIAN}
        StrCpy $R6 "Installazione in corso"
        StrCpy $R7 "Si aprirà da sola al termine."
    ${EndSelect}
  ${EndIf}
  ${SetupScaled} $R1 ${SETUP_LINE_TOP}
  ${SetupScaled} $R2 24
  !insertmacro setupStatic $setupLine 0x81 0 $R1 $R8 $R2 "$R6" ; SS_CENTER | SS_NOPREFIX
  !insertmacro setupFont $setupLine 15 TEXT
  ${SetupScaled} $R1 ${SETUP_NOTE_TOP}
  !insertmacro setupStatic $setupNote 0x81 0 $R1 $R8 $R2 "$R7"
  !insertmacro setupFont $setupNote 13 MUTED

  # The bar is a film of a few seconds, over and over: it has no measure, since what
  # NSIS and its unpacker report starts again from the front with each of their steps.
  # Windows' own bar can't be this thin, or in the app's colours, on every version.
  System::Call '*(i8, i0x80)p.r2' ; ICC_ANIMATE_CLASS
  System::Call 'comctl32::InitCommonControlsEx(pr2)'
  System::Free $2
  ${SetupScaled} $R1 ${SETUP_BAR_WIDTH}
  ${SetupScaled} $R2 ${SETUP_BAR_HEIGHT}
  IntOp $R3 $R8 - $R1
  IntOp $R3 $R3 / 2
  ${SetupScaled} $R4 ${SETUP_BAR_TOP}
  System::Call 'user32::CreateWindowEx(i0, t"SysAnimate32", t"", i0x50000005, iR3, iR4, iR1, iR2, p$setupPage, p0, p0, p0)p.r3' ; ACS_CENTER | ACS_AUTOPLAY
  !insertmacro setupColours $3 TEXT
  SendMessage $3 0x467 0 "STR:$PLUGINSDIR\setup.avi" ; ACM_OPENW
FunctionEnd
!macroend

!macro customCheckAppRunning
  ${IfNot} ${Silent}
    SpiderBanner::Destroy
    ShowWindow $HWNDPARENT ${SW_SHOW}
    System::Call 'user32::SetLayeredWindowAttributes(p$HWNDPARENT, i0, i255, i2)'
    BringToFront
  ${EndIf}
  !insertmacro IS_POWERSHELL_AVAILABLE
  !insertmacro _CHECK_APP_RUNNING
!macroend

# At the end of the install. Over an installed version electron-builder leaves the Start menu's entry as it finds it,
# and then opens the app through it. An entry that points at a copy long deleted would stay wrong, and the setup would
# wait behind Windows' question about it. So the entry is written anew where there is one (a person who took it out
# doesn't get it back), and the app itself is opened.
!macro customInstall
  ${If} ${FileExists} "$newStartMenuLink"
    CreateShortCut "$newStartMenuLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
  ${EndIf}
  StrCpy $launchLink "$appExe"
!macroend

!else

# Windows asks this before it removes the app. What people fear for is said with it.
!pragma warning disable 6030 ; these texts take the place of electron-builder's own
!macro customHeader
  LangString areYouSureToUninstall ${LANG_ENGLISH} "Remove exxperts from this computer?$\r$\n$\r$\nYour rooms stay. Install exxperts again, and they are all there."
  LangString areYouSureToUninstall ${LANG_GERMAN} "exxperts von diesem Computer entfernen?$\r$\n$\r$\nDeine Räume bleiben. Wenn du exxperts wieder installierst, sind sie alle da."
  LangString areYouSureToUninstall ${LANG_FRENCH} "Supprimer exxperts de cet ordinateur ?$\r$\n$\r$\nVos salons restent. Si vous réinstallez exxperts, vous les retrouverez tous."
  LangString areYouSureToUninstall ${LANG_SPANISHINTERNATIONAL} "¿Quitar exxperts de este ordenador?$\r$\n$\r$\nTus salas se quedan. Si vuelves a instalar exxperts, estarán todas ahí."
  LangString areYouSureToUninstall ${LANG_ITALIAN} "Rimuovere exxperts da questo computer?$\r$\n$\r$\nLe tue stanze restano. Se installi di nuovo exxperts, le ritrovi tutte."
!macroend

!macro customCheckAppRunning
  !insertmacro IS_POWERSHELL_AVAILABLE
  !insertmacro _CHECK_APP_RUNNING
!macroend

!endif

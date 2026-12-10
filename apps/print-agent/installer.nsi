# -*- coding: utf-8 -*-
Unicode True
RequestExecutionLevel user
Name "NexoPOS Impresion"
OutFile "${OUTPUT_FILE}"
SetCompressor /SOLID lzma
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "WinVer.nsh"
!include "x64.nsh"
BrandingText "NexoPOS"
VIProductVersion "1.2.1.0"
VIAddVersionKey "ProductName" "NexoPOS Impresion"
VIAddVersionKey "FileDescription" "Instalador del conector de impresoras NexoPOS"
VIAddVersionKey "FileVersion" "1.2.1"
VIAddVersionKey "LegalCopyright" "NexoPOS"
!define MUI_WELCOMEPAGE_TITLE "Instalar impresora para NexoPOS"
!define MUI_WELCOMEPAGE_TEXT "Prepara este equipo para imprimir comprobantes desde el punto de venta.$\r$\n$\r$\nIncluye todos los componentes necesarios. No necesitas instalar Node.js ni elegir carpetas.$\r$\n$\r$\nWindows puede pedir confirmar el certificado local localhost de este equipo.$\r$\n$\r$\nAl terminar, vuelve a la pestaña del POS para elegir tu impresora e imprimir una prueba."
!define MUI_FINISHPAGE_TITLE "Conector de impresion instalado"
!define MUI_FINISHPAGE_TEXT "El conector iniciara automaticamente con tu usuario de Windows.$\r$\n$\r$\nVuelve a la pestaña del POS que dejaste abierta. Elige tu impresora y pulsa Imprimir prueba sin venta."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_LANGUAGE "Spanish"
Function .onInit
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "Este instalador requiere Windows 10 o posterior de 64 bits." /SD IDOK
    Abort
  ${EndIf}
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "Este instalador requiere Windows de 64 bits." /SD IDOK
    Abort
  ${EndIf}
FunctionEnd
Section
  InitPluginsDir
  SetOutPath "$PLUGINSDIR\payload"
  File "${PAYLOAD_DIR}\server.cjs"
  File "${PAYLOAD_DIR}\worker.cjs"
  File "${PAYLOAD_DIR}\windows.ps1"
  File "${PAYLOAD_DIR}\install-windows.ps1"
  File "${PAYLOAD_DIR}\uninstall-windows.ps1"
  File "${PAYLOAD_DIR}\launch-hidden.ps1"
  File "${PAYLOAD_DIR}\install.cmd"
  File "${PAYLOAD_DIR}\README.md"
  SetOutPath "$PLUGINSDIR\payload\runtime"
  File "${PAYLOAD_DIR}\runtime\node.exe"
  File "${PAYLOAD_DIR}\runtime\LICENSE"
  File "${PAYLOAD_DIR}\runtime\runtime.json"
  SetOutPath "$TEMP"
  DetailPrint "Preparando impresion en este equipo..."
  nsExec::ExecToStack '"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\payload\install-windows.ps1" -NoBrowser'
  Pop $0
  Pop $1
  FileOpen $2 "$TEMP\nexopos-print-install.log" w
  FileWrite $2 "$1"
  FileClose $2
  ${If} $0 != "0"
    DetailPrint "$1"
    MessageBox MB_OK|MB_ICONSTOP "No se pudo completar la instalacion.$\r$\n$\r$\n$1" /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
SectionEnd

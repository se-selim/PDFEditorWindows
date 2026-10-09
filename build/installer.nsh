; Windows Explorer right-click commands, written per user (no admin rights).
; Keep the keys and commands in step with electron/ipc/shellIntegration.cjs.

!macro PDFEditorVerb EXT KEY LABEL ACTION
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\${EXT}\shell\${KEY}" "MUIVerb" "${LABEL}"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\${EXT}\shell\${KEY}" "Icon" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}",0'
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\${EXT}\shell\${KEY}" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\${EXT}\shell\${KEY}\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --shell=${ACTION} "%1"'
!macroend

!macro PDFEditorConvert EXT
  !insertmacro PDFEditorVerb "${EXT}" "PDFEditor.ToPdf" "Convert to PDF with SKPdfEditor" "convert"
!macroend

!macro PDFEditorRemove EXT KEY
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\${EXT}\shell\${KEY}"
!macroend

!macro customInstall
  !insertmacro PDFEditorVerb ".pdf" "PDFEditor.Combine" "Combine with SKPdfEditor" "combine"
  !insertmacro PDFEditorConvert ".jpg"
  !insertmacro PDFEditorConvert ".jpeg"
  !insertmacro PDFEditorConvert ".png"
  !insertmacro PDFEditorConvert ".bmp"
  !insertmacro PDFEditorConvert ".gif"
  !insertmacro PDFEditorConvert ".tif"
  !insertmacro PDFEditorConvert ".tiff"
  !insertmacro PDFEditorConvert ".webp"
  !insertmacro PDFEditorConvert ".docx"
  !insertmacro PDFEditorConvert ".doc"
  !insertmacro PDFEditorConvert ".xlsx"
  !insertmacro PDFEditorConvert ".xls"
  !insertmacro PDFEditorConvert ".pptx"
  !insertmacro PDFEditorConvert ".ppt"
  !insertmacro PDFEditorConvert ".odt"
  !insertmacro PDFEditorConvert ".ods"
  !insertmacro PDFEditorConvert ".odp"
  !insertmacro PDFEditorConvert ".rtf"
  !insertmacro PDFEditorConvert ".txt"
  !insertmacro PDFEditorConvert ".md"
  !insertmacro PDFEditorConvert ".html"
  !insertmacro PDFEditorConvert ".htm"
!macroend

!macro customUnInstall
  !insertmacro PDFEditorRemove ".pdf" "PDFEditor.Combine"
  !insertmacro PDFEditorRemove ".jpg" "PDFEditor.ToPdf"
  !insertmacro PDFEditorRemove ".jpeg" "PDFEditor.ToPdf"
  !insertmacro PDFEditorRemove ".png" "PDFEditor.ToPdf"
  !insertmacro PDFEditorRemove ".bmp" "PDFEditor.ToPdf"
  !insertmacro PDFEditorRemove ".gif" "PDFEditor.ToPdf"
  !insertmacro PDFEditorRemove ".tif" "PDFEditor.ToPdf"
  !insertmacro PDFEditorRemove ".tiff" "PDFEditor.ToPdf"
  !insertmacro PDFEditorRemove ".webp" "PDFEditor.ToPdf"
  !insertmacro PDFEditorRemove ".docx" "PDFEditor.ToPdf"
  !insertmacro PDFEditorRemove ".doc" "PDFEditor.ToPdf"
  !insertmacro PDFEditorRemove ".xlsx" "PDFEditor.ToPdf"
  !insertmacro PDFEditorRemove ".xls" "PDFEditor.ToPdf"
  !insertmacro PDFEditorRemove ".pptx" "PDFEditor.ToPdf"
  !insertmacro PDFEditorRemove ".ppt" "PDFEditor.ToPdf"
  !insertmacro PDFEditorRemove ".odt" "PDFEditor.ToPdf"
  !insertmacro PDFEditorRemove ".ods" "PDFEditor.ToPdf"
  !insertmacro PDFEditorRemove ".odp" "PDFEditor.ToPdf"
  !insertmacro PDFEditorRemove ".rtf" "PDFEditor.ToPdf"
  !insertmacro PDFEditorRemove ".txt" "PDFEditor.ToPdf"
  !insertmacro PDFEditorRemove ".md" "PDFEditor.ToPdf"
  !insertmacro PDFEditorRemove ".html" "PDFEditor.ToPdf"
  !insertmacro PDFEditorRemove ".htm" "PDFEditor.ToPdf"
!macroend

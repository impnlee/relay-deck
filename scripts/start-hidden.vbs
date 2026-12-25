' impnlee Relay Deck: start the server in the background with no console window.
' Used by the Startup folder shortcut for autostart.
Option Explicit
Dim shell, fso, root, nodeExe, cmd
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
nodeExe = "node"
If fso.FileExists(root & "\node.exe") Then
  nodeExe = root & "\node.exe"
ElseIf fso.FileExists(shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\nodejs\node.exe") Then
  nodeExe = shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\nodejs\node.exe"
End If
cmd = """" & nodeExe & """ """ & root & "\server\index.js"""
shell.CurrentDirectory = root
' 0 hides the window, False returns at once.
shell.Run cmd, 0, False

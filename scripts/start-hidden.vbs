' impnlee Relay Deck: start the server in the background with no console window.
' Used by "npm run start-hidden", scripts\start-relay.cmd and the Windows installer.
' The server log goes to run\relay.log.
Option Explicit
Dim shell, fso, root, nodeExe, cmd, q
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
nodeExe = "node"
If fso.FileExists(root & "\node.exe") Then
  nodeExe = root & "\node.exe"
ElseIf fso.FileExists(shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\nodejs\node.exe") Then
  nodeExe = shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\nodejs\node.exe"
End If
If Not fso.FolderExists(root & "\run") Then fso.CreateFolder(root & "\run")
q = Chr(34)
cmd = "cmd /c " & q & q & nodeExe & q & " " & q & root & "\server\index.js" & q & " >> " & q & root & "\run\relay.log" & q & " 2>&1" & q
shell.CurrentDirectory = root
' 0 hides the window, False returns at once.
shell.Run cmd, 0, False

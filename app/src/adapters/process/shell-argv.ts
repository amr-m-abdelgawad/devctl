// A shell task is one argv string. The host shell quotes nothing else: the
// configured command is already the script the user wrote.
export function shellCommand(args: string[]): string[] {
  if (process.platform === "win32") {
    return ["cmd.exe", "/c", args.join(" ")];
  }
  return ["/bin/sh", "-c", args.join(" ")];
}

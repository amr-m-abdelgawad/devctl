import { describe, expect, test } from "bun:test";
import { createBunPtyRuntime } from "./bun-pty.ts";

describe("bun pty", () => {
  test("a task sees a real terminal, color, and typed input", async () => {
    const script = [
      'process.stdout.write("tty:" + String(process.stdout.isTTY) + "\\n");',
      'process.stdout.write("\\u001b[32mgreen\\u001b[0m\\n");',
      'process.stdin.once("data", (chunk) => {',
      '  process.stdout.write("got:" + chunk.toString());',
      "  process.exit(0);",
      "});",
    ].join("");
    const chunks: Uint8Array[] = [];
    let code = -1;
    const handle = createBunPtyRuntime().spawn({
      args: [process.execPath, "-e", script],
      shell: false,
      workDir: "",
      env: { PATH: process.env.PATH ?? "" },
      cols: 80,
      rows: 24,
    });
    handle.onData((data) => chunks.push(data));
    handle.onExit((status) => {
      code = status;
    });
    const started = Date.now();
    let output = "";
    while (!output.includes("green") && Date.now() - started < 3_000) {
      await Bun.sleep(20);
      output = new TextDecoder().decode(Buffer.concat(chunks));
    }
    // Enter is a carriage return. A Unix PTY turns that into a newline for the
    // program. Windows ConPTY only hands the line over when it sees CR.
    handle.write("sam\r");
    const deadline = Date.now() + 3_000;
    while (code < 0 && Date.now() < deadline) {
      await Bun.sleep(20);
      output = new TextDecoder().decode(Buffer.concat(chunks));
    }
    handle.close();
    expect(output).toContain("tty:true");
    // ConPTY rewrites the reset sequence `\x1b[0m` to `\x1b[m`. The green SGR is what must survive.
    expect(output).toContain("\u001b[32mgreen");
    expect(output).toContain("got:sam");
    expect(code).toBe(0);
  });
});
// Hidden typing in the terminal: raw mode, nothing is echoed (not even stars), nothing is written anywhere.
// Enter ends the value, Backspace deletes, Ctrl+C cancels. A paste arrives as one chunk and is taken as typed
// (escape sequences such as bracketed-paste markers are dropped).
// When the input is not a terminal (a pipe, as in the automatic test) the values are read line by line instead.

// lines from a pipe, read once and handed out one by one
let piped = null;
async function nextPipedLine(input) {
  if (!piped) {
    let all = "";
    input.setEncoding("utf-8");
    for await (const chunk of input) all += chunk;
    piped = all.split(/\r?\n/);
  }
  return piped.length ? piped.shift() : null;
}

export class Cancelled extends Error {}

export async function askHidden(question, { input = process.stdin, output = process.stdout } = {}) {
  output.write(question);
  if (!input.isTTY) {
    const line = await nextPipedLine(input);
    output.write("\n");
    if (line == null) throw new Cancelled("input_ended");
    return line;
  }
  return new Promise((resolve, reject) => {
    let value = "";
    const wasRaw = !!input.isRaw;
    input.setRawMode(true);
    input.setEncoding("utf-8");
    input.resume();
    const done = (err) => {
      input.removeListener("data", onData);
      input.setRawMode(wasRaw);
      input.pause();
      output.write("\n");
      if (err) reject(err); else resolve(value);
    };
    function onData(chunk) {
      // drop escape sequences (arrows, bracketed paste markers ...)
      const s = String(chunk).replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, "").replace(/\x1b./g, "");
      for (const ch of s) {
        if (ch === "\r" || ch === "\n") return done();
        if (ch === "\u0003") return done(new Cancelled("ctrl_c"));
        if (ch === "\u007f" || ch === "\b") { value = [...value].slice(0, -1).join(""); continue; }
        if (ch < " ") continue; // other control keys
        value += ch;
      }
    }
    input.on("data", onData);
  });
}

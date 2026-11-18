// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł pomocniczy testów: tworzenie potoku nazwanego (FIFO) programem systemowym mkfifo.

/** Tworzy potok nazwany pod podaną ścieżką; błąd programu kończy test niepowodzeniem. */
function mkfifoSync(path: string): void {
  const done = Bun.spawnSync(["mkfifo", path]);
  if (done.exitCode !== 0) throw new Error("mkfifo failed: " + Buffer.from(done.stderr).toString("utf-8"));
}

export { mkfifoSync };

# verify

Runs your own checks (typecheck, lint, tests) the moment Claude edits or
writes a file, and hands any failure straight back to Claude inside the same
tool result. Claude sees the compiler or test output right after the change
that caused it and fixes it in the same turn, instead of you finding it later.

A check that passes adds nothing: Claude sees no extra text and the transcript
is unchanged.

## Options

| Option | Meaning |
| --- | --- |
| `commands` | One check per entry, written `extensions: command`. Several extensions are comma-separated. `{file}` in the command is replaced by the edited file's path, quoted for the shell. |
| `timeoutSeconds` | How long a check may run before it is stopped (default 60, at most 600). A stopped check is reported to Claude as one that could not run. |

```json
{
  "commands": [
    "ts,tsx: npx tsc --noEmit",
    "ts,tsx,js: npx eslint {file}",
    "py: ruff check {file}",
    "go: go vet ./..."
  ]
}
```

With `commands` empty (the default) the mod does nothing.

## Behaviour

- Fires after a **successful** `Edit` or `Write`. A refused call, or one the
  tool reported as an error, runs nothing.
- Every rule whose extensions include the file's (case-insensitive) runs, one
  after another, through `sh -c` in the session's working directory.
- A non-zero exit, or a check that cannot run (timeout, no shell), is attached
  as a note naming the file, the command, its exit code and the **end** of its
  output (4,000 characters at most, where failures usually print).
- An entry that is not `extensions: command` is skipped, and the person is
  told at session start.

## Limits

- Needs a POSIX `sh`; it does not run on Windows.
- Only `Edit` and `Write` are watched. A file Claude creates or changes
  through a shell command (`echo > file`, `sed -i`, a code generator) is not
  checked, and Claude sometimes picks `Bash` for a simple write.
- A check runs on every edit, so keep them fast. Prefer a per-file command
  (`{file}`) over a whole-project one where the tool allows it.
- The commands are yours and run with your permissions, outside Claude's
  permission prompts. Set them in your own settings, and do not take them from
  a repository you do not trust.

## Try it

    claude --plugin-dir mods/verify

## Testing

    claude plugin test mods/verify

// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł schematów wejścia podsystemu shell. Odpowiada za opisy narzędzi dla modelu oraz
// schematy JSON pól Bash, PowerShell, Jobs i Monitor; granice liczbowe pochodzą z ustawień.

import type { JsonSchemaObject, JsonSchemaProperty } from "../tool.ts";
import { NOTIFY_MODES, SIGNAL_NAMES } from "./job.ts";
import { OUTPUT_MODES } from "./output.ts";
import { FOREGROUND_S, WAIT_MAX_S } from "./settings.ts";
import type { ShellSettings } from "./settings.ts";

// --- Opisy narzędzi ---
/** Opis narzędzia Bash dla modelu (3-second rule, persistent session, background jobs). */
function bashDescription(settings: ShellSettings): string {
  const fg = FOREGROUND_S;
  return [
    "Runs a bash command; the working directory, variables, functions, aliases, options and activated environments persist between calls.",
    "",
    "# Instructions",
    "- The bash session persists between calls: cd, export, source .venv/bin/activate, functions and aliases work in later commands. A named session (shell) gives an independent shell; restart=true starts the session afresh.",
    "- cwd or env runs the command once in a subshell (session state unchanged).",
    "- The foreground lasts at most " + fg + " s; a longer command keeps running in the background as job-N (result BG, then Jobs or Monitor) and the session returns to its state snapshot.",
    "- timeout_s (timeout in ms) limits the whole background job, none by default. sleep, wait, watch, tail -f and read -t are forbidden in the foreground.",
    "- background=true (or run_in_background=true) starts the command in the background right away with the session state (variables, functions, directory); state changes from the background do not come back to the session.",
    "- Full output lives in stdoutPath and stderrPath; a non-zero code is reported by the first line EXIT, SIG, LOST or TIMEOUT.",
    "- exit, an error under set -e or an unset variable under set -u end the session shell; the next call gets a new shell from the state snapshot.",
    "- progress_regex (numeric group 1, example: (\\d+)%) adds a percentage to progress notifications; notify (exit, error, none) filters the notification about the end of a background job.",
    "",
    "Do NOT use it for Danaco catalogue programs with input and output files; ProgramsRun does that. Do NOT use it to read, search or edit files; Read, SearchFile, SearchContent and Edit do that. Do NOT put credentials in the command or env. NEVER run interactive commands that wait for a terminal.",
    "",
    'Example: command "cd /path/project && source .venv/bin/activate", then command "pytest -q" (goes to the background after ' + fg + " s); background: command \"make build\", background true, timeout_s 1800.",
  ].join("\n");
}

/** Opis narzędzia Jobs dla modelu. */
function jobsDescription(settings: ShellSettings): string {
  const wait = WAIT_MAX_S;
  return [
    "Handles background jobs from Bash and PowerShell: state, incremental output, stop, rerun, purge of finished jobs and the state of shell sessions.",
    "",
    "# Instructions",
    "- Without job_id, status and output refer to the last background job; stop and rerun require job_id.",
    "- output returns new output from cursor (field nextCursor of the data) or from byte since.",
    "- wait_s waits at most " + wait + " s for the end of a job or new output (3-second rule); longer waiting needs another call.",
    "- stop sends signal to the process group and KILL after grace_s seconds; rerun starts the same command as a new job.",
    "- The state is a row: RUN, DONE, FAIL, STOP or STALL (no output for longer than " + settings.JOBS_STALL_S + " s), job_id, exit code and age in seconds.",
    "- Finished jobs are removed after DANACO_TOOLS_SHELL_JOBS_KEEP_DAYS days (default " + settings.JOBS_KEEP_DAYS + ").",
    "- wait_any waits up to wait_s for the end of any background job and returns its state like status; after the time it returns OK 0 and a running: row.",
    "- progress_regex (numeric group 1, example: (\\d+)%) appends the progress percentage to the state row.",
    "- shells returns bash sessions: name, PID, directory, busy flag and current job.",
    "- Live observation of many jobs with a line filter is Monitor.",
    "",
    "Do NOT use it to run new commands; Bash does that. Do NOT poll a job in a loop without wait_s. Do NOT rerun non-idempotent commands (deployment, database writes, sending) without confirmation.",
    "",
    'Example: action output, job_id "job-3", cursor from the previous result, wait_s ' + wait + ".",
  ].join("\n");
}

/** Opis narzędzia Monitor dla modelu. */
function monitorDescription(settings: ShellSettings): string {
  return [
    "Observes live output of background jobs (one job or all running) and returns new lines and job end events.",
    "",
    "# Instructions",
    "- Without job_id it observes all running background jobs of the session; lines are prefixed with job-N (job-N! means stderr).",
    "- pattern narrows the result to matching lines (RegExp); end events (DONE, FAIL, STOP) always arrive.",
    "- until: match (default) returns after the first new lines or event, exit waits for the end of all observed jobs, timeout waits the full wait_s.",
    "- wait_s is at most " + WAIT_MAX_S + " s (3-second rule); longer observation needs further calls with cursor.",
    "- cursor from the result (field nextCursor) in the next call returns only new lines and new events.",
    "- While waiting, the last line goes to partial progress views.",
    "",
    "Do NOT use it to run commands; Bash does that. Do NOT use it to stop a job; Jobs action=stop does that.",
    "",
    'Example: job_id "job-4", pattern "error|FAILED|passed", wait_s ' + WAIT_MAX_S + "; the next call with cursor from the previous result.",
  ].join("\n");
}

/** Opis narzędzia PowerShell dla modelu. */
function powershellDescription(settings: ShellSettings): string {
  const fg = FOREGROUND_S;
  return [
    "Runs a PowerShell (pwsh) command on the session host with the same foreground and background model as Bash.",
    "",
    "# Instructions",
    "- Every call is a separate pwsh -NoProfile -NonInteractive process; state does not persist between calls.",
    "- The foreground lasts at most " + fg + " s; a longer command keeps running in the background as job-N (Jobs, Monitor). timeout_s limits the whole background job.",
    "- Waiting commands (Start-Sleep, sleep, wait) are forbidden in the foreground; run them with background=true.",
    "- Working directory: cwd or the current directory of the bash session.",
    "",
    "Do NOT use it for commands inside the Windows machine; VmWindowsExec does that. Do NOT use it for bash commands; Bash does that.",
    "",
    'Example: command "Get-ChildItem -Recurse -Filter *.ps1 | Measure-Object".',
  ].join("\n");
}

// --- Schematy pól ---
/** Pola Bash; granice z ustawień. */
function shellProperties(settings: ShellSettings): Record<string, JsonSchemaProperty> {
  return {
    command: { type: "string", minLength: 1, maxLength: settings.COMMAND_MAX_CHARS, description: "Bash command to run. Default: none (required)." },
    cwd: { type: "string", description: "Directory for a one-off run in a subshell (session state unchanged). Default: the bash session directory." },
    timeout_s: { type: "integer", minimum: 1, maximum: settings.TIMEOUT_MAX_S, description: "Limit of the whole background job in seconds; the job is stopped afterwards. The foreground always lasts at most " + FOREGROUND_S + " s. Default: no limit." },
    timeout: { type: "integer", minimum: 1, maximum: settings.TIMEOUT_MAX_S * 1000, description: "Limit of the whole background job in milliseconds (equivalent of timeout_s). Default: no limit." },
    background: { type: "boolean", default: false, description: "Runs the command as a background job with the session state and returns jobId at once. Default: false." },
    run_in_background: { type: "boolean", default: false, description: "Equivalent of background. Default: false." },
    shell: { type: "string", pattern: "^[A-Za-z0-9_-]{1,32}$", description: "Name of the bash session; another name gives an independent shell. Default: main." },
    restart: { type: "boolean", default: false, description: "Starts the bash session afresh before the command (clean state). Default: false." },
    stdin: { type: "string", description: "Text passed to the command on standard input, up to " + settings.STDIN_MAX_CHARS + " characters. Default: none." },
    env: { type: "object", description: "Additional environment variables {name: value} from the allow list (" + settings.ENV_ALLOWED.join(", ") + "); no credentials. Default: none." },
    max_output_chars: { type: "integer", minimum: 0, maximum: settings.RESULT_MAX_CHARS, description: "Maximum characters of output in the result (head and tail). Default: " + settings.OUTPUT_MAX_CHARS + "." },
    tail: { type: "boolean", default: false, description: "Returns only the end of the output; equivalent of output=tail when output is omitted. Default: false." },
    merge_stderr: { type: "boolean", default: false, description: "Writes stderr together with stdout in event order. Default: false." },
    description: { type: "string", maxLength: settings.DESCRIPTION_MAX_CHARS, description: "Short description of the command; used as label when label is omitted. Default: none." },
    output: { type: "string", enum: [...OUTPUT_MODES], description: "Output mode in the result: auto, head_tail, head, tail, stderr, errors, summary or none. Default: auto." },
    output_filter: { type: "string", maxLength: settings.REGEX_MAX_CHARS, description: "Regular expression; the result holds only matching lines. Default: none." },
    filter_context: { type: "integer", minimum: 0, maximum: settings.FILTER_CONTEXT_MAX, description: "Number of context lines around output_filter matches. Default: 0." },
    dedupe_lines: { type: "boolean", description: "Collapses consecutive identical lines into line (×N). Default: true." },
    quiet_on_success: { type: "boolean", description: "With exit code 0 returns only the OK line without output. Default: false." },
    label: { type: "string", maxLength: settings.LABEL_MAX_CHARS, description: "Job label visible on the list and in the journal. Default: the beginning of description." },
    stdin_file: { type: "string", description: "File passed to the command on standard input. Default: none." },
    max_mem_mb: { type: "integer", minimum: 0, description: "Virtual memory limit of the command in MB; in the foreground the command then runs in a subshell (session state unchanged); 0 means no limit. Default: 0." },
    max_cpu_s: { type: "integer", minimum: 0, description: "CPU time limit of the command in seconds; in the foreground in a subshell (session state unchanged); 0 means no limit. Default: 0." },
    nice: { type: "integer", minimum: 0, maximum: settings.NICE_MAX, description: "Priority reduction of the command (nice), 0–" + settings.NICE_MAX + "; in the foreground in a subshell (session state unchanged). Default: 0." },
    progress_regex: { type: "string", maxLength: settings.PROGRESS_REGEX_MAX_CHARS, description: "Regular expression with a numeric group 1, example: (\\d+)%; the last match in the output gives the progress percentage in progress views and in the job state row. Default: the value of DANACO_TOOLS_SHELL_PROGRESS_REGEX (empty = disabled)." },
    notify: { type: "string", enum: [...NOTIFY_MODES], description: "With background=true: notification about the end of the job: exit (always), error (only a non-zero exit code) or none. Default: the value of DANACO_TOOLS_SHELL_JOBS_NOTIFY (exit)." },
  };
}

/** Schemat wejścia Bash. */
function bashSchema(settings: ShellSettings): JsonSchemaObject {
  return { type: "object", properties: shellProperties(settings), required: ["command"] };
}

/** Schemat wejścia PowerShell: jak Bash bez `shell` i `restart`, inny opis `command` i `cwd`. */
function powershellSchema(settings: ShellSettings): JsonSchemaObject {
  const { shell: _shell, restart: _restart, ...rest } = shellProperties(settings);
  rest["command"] = { type: "string", minLength: 1, maxLength: settings.COMMAND_MAX_CHARS, description: "PowerShell command to run. Default: none (required)." };
  rest["cwd"] = { type: "string", description: "Working directory of the command. Default: the current directory of the bash session." };
  return { type: "object", properties: rest, required: ["command"] };
}

/** Akcje Jobs. */
const JOB_ACTIONS = ["status", "output", "stop", "list", "rerun", "purge", "wait_any", "shells"] as const;
/** Zdarzenia kończące oczekiwanie Jobs. */
const JOB_UNTIL = ["exit", "output", "any"] as const;
/** Warunki powrotu Monitor. */
const MONITOR_UNTIL = ["match", "exit", "timeout"] as const;

/** Schemat wejścia Jobs. */
function jobsSchema(settings: ShellSettings): JsonSchemaObject {
  return {
    type: "object",
    required: ["action"],
    properties: {
      action: { type: "string", enum: [...JOB_ACTIONS], description: "Operation: status, output, stop, list, rerun, purge or shells (bash sessions). wait_any waits up to wait_s for the end of any background job of this session and returns its result like status; without running jobs it returns OK 0. Default: none (required)." },
      job_id: { type: "string", maxLength: settings.JOB_ID_MAX_CHARS, description: "Job identifier in the job-N format. Default: the last background job; stop and rerun require a value." },
      since: { type: "integer", minimum: 0, maximum: settings.SINCE_MAX, description: "Byte from which both output streams are read; cursor serves incremental reads. Default: 0." },
      cursor: { type: "string", description: "Cursor <stdout>.<stderr> from the previous output result (field nextCursor). Default: none." },
      wait_s: { type: "integer", minimum: 0, maximum: settings.WAIT_S_INPUT_MAX, description: "Seconds to wait for an event, effectively at most " + WAIT_MAX_S + " (3-second rule). Default: 0; with wait_for or until " + WAIT_MAX_S + "." },
      max_output_chars: { type: "integer", minimum: 0, maximum: settings.RESULT_MAX_CHARS, description: "Maximum characters of output in the result. Default: " + settings.OUTPUT_MAX_CHARS + "." },
      wait_for: { type: "string", maxLength: settings.REGEX_MAX_CHARS, description: "Regular expression; waits for a line from cursor or since and returns matching lines. Default: none." },
      until: { type: "string", enum: [...JOB_UNTIL], description: "Event ending the wait: exit, output or any. Default: exit for status, any for output." },
      output: { type: "string", enum: [...OUTPUT_MODES], description: "Output mode in the result: auto, head_tail, head, tail, stderr, errors, summary or none. Default: auto." },
      output_filter: { type: "string", maxLength: settings.REGEX_MAX_CHARS, description: "Regular expression; the result holds only matching lines. Default: none." },
      filter_context: { type: "integer", minimum: 0, maximum: settings.FILTER_CONTEXT_MAX, description: "Number of context lines around output_filter matches. Default: 0." },
      dedupe_lines: { type: "boolean", description: "Collapses consecutive identical lines into line (×N). Default: true." },
      signal: { type: "string", enum: Object.keys(SIGNAL_NAMES), description: "Signal for action=stop: TERM, INT, HUP or KILL. Default: TERM." },
      grace_s: { type: "number", minimum: 0, maximum: settings.GRACE_MAX_S, description: "Seconds of grace before KILL with action=stop. Default: " + settings.TERM_GRACE_S + "." },
      older_than_s: { type: "integer", minimum: 0, maximum: settings.OLDER_THAN_MAX_S, description: "For action=purge: removes finished jobs older than the given number of seconds. Default: 0 (all finished)." },
      progress_regex: { type: "string", maxLength: settings.PROGRESS_REGEX_MAX_CHARS, description: "For status and output: regular expression with a numeric group 1, example: (\\d+)%; the last match in the job output gives a percentage at the end of the state row. Default: the value stored at job start or DANACO_TOOLS_SHELL_PROGRESS_REGEX (without the suffix in the row)." },
    },
  };
}

/** Schemat wejścia Monitor. */
function monitorSchema(settings: ShellSettings): JsonSchemaObject {
  return {
    type: "object",
    properties: {
      job_id: { type: "string", maxLength: settings.JOB_ID_MAX_CHARS, description: "Job in the job-N format. Default: all running background jobs of the session." },
      pattern: { type: "string", maxLength: settings.REGEX_MAX_CHARS, description: "Regular expression filtering lines. Default: all lines." },
      wait_s: { type: "integer", minimum: 0, maximum: WAIT_MAX_S, description: "Longest wait in seconds, at most " + WAIT_MAX_S + " (3-second rule); 0 returns the current state without waiting. Default: 0." },
      until: { type: "string", enum: [...MONITOR_UNTIL], description: "Return condition: match, exit or timeout. Default: match." },
      max_lines: { type: "integer", minimum: 1, maximum: settings.MONITOR_LINES_CEILING, description: "Maximum number of returned lines (the last ones). Default: " + settings.MONITOR_MAX_LINES + "." },
      cursor: { type: "string", description: "Cursor from the previous Monitor result (field nextCursor); returns only new lines and events. Default: none." },
    },
  };
}

export { bashDescription, jobsDescription, monitorDescription, powershellDescription, shellProperties, bashSchema, powershellSchema, jobsSchema, monitorSchema, JOB_ACTIONS, JOB_UNTIL, MONITOR_UNTIL };

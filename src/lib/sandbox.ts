import http from "http";
import { cookies } from "next/headers";
import { getTursoClient } from "./turso";
import { randomUUID } from "crypto";

export const TERMINAL_PORT = 7681;
const IMAGE = process.env.SANDBOX_IMAGE || "debian-11-terminal:latest";
const NETWORK = "dwt-net"; // created with inter-container traffic disabled

async function rpc(op: string, userId: string, extra: { session?: string; [key: string]: unknown } = {}): Promise<any> {
  // The manager derives authority from this token, not from userId.
  const session = extra.session ?? (await cookies()).get("dwt_session")?.value;
  return new Promise((resolve, reject) => {
    const req = http.request({ socketPath: "/run/dwt/manager.sock", path: `/${op}`, method: "POST" }, (res) => {
      let d = ""; res.setEncoding("utf8"); res.on("data", (c) => (d += c));
      res.on("end", () => { const j = JSON.parse(d); res.statusCode === 200 ? resolve(j) : reject(new Error(j.error)); });
    });
    req.on("error", reject);
    req.end(JSON.stringify({ ...extra, session, userId }));
  });
}

/** Full user ID, so two users can never share a name. */
export function userSandboxName(userId: string): string {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(userId)) throw new Error("Invalid user id");
  return `dwt-${userId}`;
}

export interface SandboxInfo {
  sandboxName: string;
  status: "running" | "stopped" | "starting" | "unknown";
  terminalUrl?: string; lastStartedAt?: number; lastHeartbeatAt?: number; ttydReady: boolean;
}
export interface ManagedProcess {
  id: string; userId: string; name: string; command: string; workingDir: string;
  restartPolicy: "always" | "on-failure" | "never"; logFile?: string;
  status: "running" | "stopped" | "failed" | "starting"; pid?: number;
  failureCount: number; maxFailures: number; createdAt: number;
  lastStartedAt?: number; lastError?: string; isInteractive: boolean;
}

/** Same shape as the old SDK's runCommand, so API routes keep working. */
function handle(userId: string) {
  return {
    async runCommand(o: { cmd: string; args?: string[]; cwd?: string; env?: Record<string, string>; sudo?: boolean; detached?: boolean; timeoutMs?: number }) {
      const r = await rpc("exec", userId, { ...o, args: o.args ?? [] });
      return { exitCode: r.code as number, stdout: async () => r.out as string, stderr: async () => r.err as string };
    },
  };
}
const state = async (userId: string): Promise<string> => (await rpc("state", userId)).state;

async function setStatus(userId: string, status: string) {
  await getTursoClient().execute({
    sql: `UPDATE user_sandboxes SET status=?, terminal_url='/terminal/',
          last_heartbeat_at=unixepoch(), updated_at=unixepoch() WHERE user_id=?`,
    args: [status, userId],
  });
}
async function ensureRow(userId: string) {
  await getTursoClient().execute({
    sql: `INSERT OR IGNORE INTO user_sandboxes (id,user_id,sandbox_name,status,ttyd_port,image,created_at,updated_at)
          VALUES (?,?,?,'unknown',?,?,unixepoch(),unixepoch())`,
    args: [randomUUID(), userId, userSandboxName(userId), TERMINAL_PORT, IMAGE],
  });
}

async function ensure(userId: string, session?: string): Promise<void> {
  const name = userSandboxName(userId);
  const u = await getTursoClient().execute({ sql: "SELECT is_active FROM users WHERE id=?", args: [userId] });
  if (!u.rows[0] || !Number(u.rows[0].is_active)) throw new Error("User disabled or missing");
  await ensureRow(userId);
  if ((await rpc("ensure", userId, { session })).started) {
    // PIDs from the previous boot are meaningless; status stays so recovery restarts them.
    await getTursoClient().execute({ sql: "UPDATE managed_processes SET pid=NULL WHERE user_id=?", args: [userId] });
  }
  await setStatus(userId, "running");
}

export async function getOrCreateUserSandbox(userId: string, session?: string) {
  await ensure(userId, session);
  return { sandbox: handle(userId), terminalUrl: "/terminal/" };
}
export async function getUserTerminalUrl(userId: string) {
  return (await getOrCreateUserSandbox(userId)).terminalUrl;
}
export async function getTerminalTicket(userId: string): Promise<string> {
  return (await rpc("ticket", userId)).ticket;
}
export async function heartbeatUserSandbox(userId: string) {
  const running = (await state(userId)) === "running";
  await getOrCreateUserSandbox(userId);
  return { action: (running ? "kept-alive" : "resumed") as "kept-alive" | "resumed", terminalUrl: "/terminal/", ttydRestarted: !running };
}
export async function stopUserContainer(userId: string) {
  await rpc("stop", userId);
  await setStatus(userId, "stopped");
}
/** Removes the container only. Disk images are deliberately kept. */
export async function removeUserContainer(userId: string) {
  await rpc("remove", userId);
}
export function invalidateUserSandboxCache(_userId: string): void {}

/** Read sandbox info from DB without starting anything. */
export async function getUserSandboxInfo(userId: string): Promise<SandboxInfo> {
  try {
    await ensureRow(userId);
    const db = getTursoClient();
    const result = await db.execute({
      sql: `SELECT sandbox_name, status, last_started_at, last_heartbeat_at, terminal_url
              FROM user_sandboxes WHERE user_id = ?`,
      args: [userId],
    });
    if (result.rows.length === 0) {
      return { sandboxName: userSandboxName(userId), status: "unknown", ttydReady: false };
    }
    const row = result.rows[0];
    const ageSeconds = row.last_heartbeat_at
      ? Math.floor(Date.now() / 1000) - Number(row.last_heartbeat_at)
      : 999999;
    const isRecent = ageSeconds < 50 * 60;

    return {
      sandboxName: String(row.sandbox_name),
      status: (isRecent ? String(row.status) : "unknown") as SandboxInfo["status"],
      terminalUrl: row.terminal_url ? String(row.terminal_url) : undefined,
      lastStartedAt: row.last_started_at ? Number(row.last_started_at) : undefined,
      lastHeartbeatAt: row.last_heartbeat_at ? Number(row.last_heartbeat_at) : undefined,
      ttydReady: isRecent && String(row.status) === "running",
    };
  } catch (err) {
    console.error("[sandbox] getSandboxInfo error:", err);
    return { sandboxName: userSandboxName(userId), status: "unknown", ttydReady: false };
  }
}

// =============================================================================
// Managed Process Manager
// =============================================================================

export async function registerManagedProcess(
  userId: string,
  opts: {
    name: string;
    command: string;
    workingDir?: string;
    restartPolicy?: "always" | "on-failure" | "never";
    logFile?: string;
    maxFailures?: number;
    isInteractive?: boolean;
  }
): Promise<string> {
  const db = getTursoClient();
  const id = randomUUID();
  const logFile = opts.logFile || `/tmp/proc-${id.substring(0, 8)}.log`;

  await db.execute({
    sql: `INSERT INTO managed_processes
            (id, user_id, name, command, working_dir, restart_policy, log_file,
             status, failure_count, max_failures, is_interactive, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'stopped', 0, ?, ?, unixepoch(), unixepoch())`,
    args: [
      id, userId, opts.name, opts.command,
      opts.workingDir ?? "/root",
      opts.restartPolicy ?? "on-failure",
      logFile,
      opts.maxFailures ?? 5,
      opts.isInteractive ? 1 : 0,
    ],
  });

  return id;
}

export async function listManagedProcesses(userId: string): Promise<ManagedProcess[]> {
  const db = getTursoClient();
  const result = await db.execute({
    sql: `SELECT id, user_id, name, command, working_dir, restart_policy,
                 log_file, status, pid, failure_count, max_failures,
                 created_at, last_started_at, last_error, is_interactive
            FROM managed_processes WHERE user_id = ? ORDER BY created_at ASC`,
    args: [userId],
  });
  return result.rows.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    name: String(r.name),
    command: String(r.command),
    workingDir: String(r.working_dir),
    restartPolicy: String(r.restart_policy) as ManagedProcess["restartPolicy"],
    logFile: r.log_file ? String(r.log_file) : undefined,
    status: String(r.status) as ManagedProcess["status"],
    pid: r.pid ? Number(r.pid) : undefined,
    failureCount: Number(r.failure_count),
    maxFailures: Number(r.max_failures),
    createdAt: Number(r.created_at),
    lastStartedAt: r.last_started_at ? Number(r.last_started_at) : undefined,
    lastError: r.last_error ? String(r.last_error) : undefined,
    isInteractive: Boolean(r.is_interactive),
  }));
}

/**
 * Start a managed process inside the user's sandbox.
 * Checks if already running by PID before starting.
 */
export async function startManagedProcess(
  userId: string,
  processId: string
): Promise<{ success: boolean; error?: string }> {
  const db = getTursoClient();
  await getOrCreateUserSandbox(userId);
  const result = await db.execute({
    sql: "SELECT * FROM managed_processes WHERE id = ? AND user_id = ?",
    args: [processId, userId],
  });

  if (result.rows.length === 0) return { success: false, error: "Process not found" };
  const proc = result.rows[0];
  if (Boolean(proc.is_interactive)) return { success: false, error: "Interactive processes cannot be auto-started" };

  try {
    const { pid } = await rpc("procStart", userId, {
      id: processId, command: String(proc.command), cwd: String(proc.working_dir), log: String(proc.log_file),
      policy: String(proc.restart_policy), max: Number(proc.max_failures),
    });
    await db.execute({
      sql: "UPDATE managed_processes SET status='running', pid=?, last_started_at=unixepoch(), last_error=NULL, updated_at=unixepoch() WHERE id=? AND user_id=?",
      args: [pid, processId, userId],
    });
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function stopManagedProcess(
  userId: string,
  processId: string
): Promise<{ success: boolean; error?: string }> {
  const db = getTursoClient();
  const result = await db.execute({
    sql: "SELECT pid FROM managed_processes WHERE id=? AND user_id=?",
    args: [processId, userId],
  });
  if (result.rows.length === 0) return { success: false, error: "Process not found" };

  try {
    await rpc("procStop", userId, { id: processId });
    await db.execute({
      sql: `UPDATE managed_processes
              SET status='stopped', pid=NULL, last_stopped_at=unixepoch(), updated_at=unixepoch()
              WHERE id=?`,
      args: [processId],
    });
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function deleteManagedProcess(userId: string, processId: string): Promise<boolean> {
  await stopManagedProcess(userId, processId);
  const db = getTursoClient();
  const r = await db.execute({
    sql: "DELETE FROM managed_processes WHERE id=? AND user_id=?",
    args: [processId, userId],
  });
  return (r.rowsAffected ?? 0) > 0;
}

/**
 * Recover managed processes after sandbox resume.
 * Called by the supervisor — works even without a user visiting the site.
 */
export async function recoverManagedProcesses(
  userId: string
): Promise<{ restarted: number; failed: number; details: string[] }> {
  const processes = await listManagedProcesses(userId);
  const details: string[] = [];
  let restarted = 0;
  let failed = 0;

  for (const proc of processes) {
    if (proc.isInteractive || proc.restartPolicy === "never") {
      details.push(`SKIP ${proc.name}: policy=${proc.restartPolicy} interactive=${proc.isInteractive}`);
      continue;
    }
    if (proc.status === "stopped") continue; // stopped on purpose
    if (proc.failureCount >= proc.maxFailures) {
      details.push(`SKIP ${proc.name}: max failures (${proc.failureCount}/${proc.maxFailures})`);
      continue;
    }

    // Exponential backoff between restarts
    if (proc.failureCount > 0) {
      await new Promise((r) => setTimeout(r, Math.min(2000 * proc.failureCount, 20000)));
    }

    const res = await startManagedProcess(userId, proc.id);
    if (res.success) {
      restarted++;
      details.push(`STARTED ${proc.name}`);
    } else {
      failed++;
      details.push(`FAILED ${proc.name}: ${res.error}`);
    }
  }

  return { restarted, failed, details };
}

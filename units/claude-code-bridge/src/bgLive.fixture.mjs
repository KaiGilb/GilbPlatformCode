/**
 * Stream lines of the real Claude Code CLI for the background job runtime tests (bgLive.test.mjs, via fake-claude-stream.mjs).
 *
 * Origin (REAL): cut from the logs of real runs of the CLI, 2026-11-30 and 2026-12-01 (v2.1.332 / v2.1.333):
 * .sonnet-runs/bg-agents/repro-stream.log (task_started, task_progress, background_tasks_changed, task_notification, task_updated, the "stopping them" line)
 * and .sonnet-runs/bg-live/s1/s1-stream.log (the order of init / result / task_notification / background_tasks_changed tasks:[]).
 * Those logs cut each line at 300 characters, so a line that was cut keeps exactly the fields that were visible and ends there: no field is added.
 * The bridge reads only subtype, task_id, description, status, summary, tasks, parent_task_id and is_backgrounded, and all of them are visible.
 */

const SESSION = "f5b0af17-78fd-477c-8ff4-b85f9b0373ba";
const AGENT = { task_id: "a10c352587f871f48", run_id: "0mx3u8may-0f0f013d", description: "Run timed sleeps then write proof" };

export const LINES = {
  background_tasks_changed_one: { type: "system", subtype: "background_tasks_changed", tasks: [{ task_id: AGENT.task_id, run_id: AGENT.run_id, task_type: "local_agent", subagent_type: "general-purpose", description: AGENT.description }], uuid: "22718e6e-ef72-4826-b57b-9d78c23f24f3", session_id: SESSION },
  background_tasks_changed_empty: { type: "system", subtype: "background_tasks_changed", tasks: [], uuid: "d5b8a610-2b33-4418-979f-244e7de6142b", session_id: SESSION },
  task_started_agent: { type: "system", subtype: "task_started", task_id: AGENT.task_id, run_id: AGENT.run_id, tool_use_id: "toolu_01LSccTFJCVkxAEHELqyHbAT", description: AGENT.description, subagent_type: "general-purpose", is_backgrounded: true, spawn_depth: 1, task_type: "local_agent" },
  task_progress_agent: { type: "system", subtype: "task_progress", task_id: AGENT.task_id, run_id: AGENT.run_id, tool_use_id: "toolu_01LSccTFJCVkxAEHELqyHbAT", description: "Running Sleep 290 seconds in foreground", subagent_type: "general-purpose" },
  task_started_bash_child: { type: "system", subtype: "task_started", task_id: "b689fmbkg", run_id: "0mx3u8q1s-d9793050", owned_by_subagent: true, tool_use_id: "toolu_01RVYtHBdnEdnR7qvXTkKCdn", description: "Sleep 290 seconds in foreground", is_backgrounded: false, parent_task_id: AGENT.task_id, task_type: "local_bash" },
  task_notification_completed: { type: "system", subtype: "task_notification", task_id: AGENT.task_id, run_id: AGENT.run_id, tool_use_id: "toolu_01LSccTFJCVkxAEHELqyHbAT", status: "completed" },
  task_notification_stopped: { type: "system", subtype: "task_notification", task_id: AGENT.task_id, run_id: AGENT.run_id, tool_use_id: "toolu_01LSccTFJCVkxAEHELqyHbAT", status: "stopped" },
  task_notification_killed: { type: "system", subtype: "task_notification", task_id: AGENT.task_id, run_id: AGENT.run_id, tool_use_id: "toolu_01LSccTFJCVkxAEHELqyHbAT", status: "killed" },
  task_notification_failed: { type: "system", subtype: "task_notification", task_id: AGENT.task_id, run_id: AGENT.run_id, tool_use_id: "toolu_01LSccTFJCVkxAEHELqyHbAT", status: "failed" },
  task_updated_killed: { type: "system", subtype: "task_updated", task_id: AGENT.task_id, run_id: AGENT.run_id, patch: { status: "killed", end_time: 1796078217459 }, uuid: "0927cbf9-c3da-48b6-a084-214d9f0169f0", session_id: SESSION },
};

/** The line the CLI wrote when its 10-minute wait ended (repro-stream.log, 22:36:57); it is on the CLI's error output, not a JSON line. */
export const STOPPING_LINE = 'Background tasks still running 10m after the last turn (subagent "Run timed sleeps then write proof"); stopping them. Set CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0 to wait indefinitely.';
export const AGENT_DESCRIPTION = AGENT.description;
export const AGENT_ID = AGENT.task_id;

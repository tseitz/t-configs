const WORK_START_HOUR = 9;
const WORK_END_HOUR = 17;
const HOUR_MS = 60 * 60 * 1000;

const isWeekday = date => date.getDay() >= 1 && date.getDay() <= 5;

function inWorkingHours(ms) {
  const date = new Date(ms);
  return isWeekday(date) && date.getHours() >= WORK_START_HOUR && date.getHours() < WORK_END_HOUR;
}

// Days advance through local Date setters, never +24h, so a DST change can't shift the window.
function workingMs(fromMs, toMs) {
  if (!(toMs > fromMs)) return 0;
  let total = 0;
  const day = new Date(fromMs);
  day.setHours(0, 0, 0, 0);
  while (day.getTime() < toMs) {
    if (isWeekday(day)) {
      const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), WORK_START_HOUR).getTime();
      const end = new Date(day.getFullYear(), day.getMonth(), day.getDate(), WORK_END_HOUR).getTime();
      total += Math.max(0, Math.min(end, toMs) - Math.max(start, fromMs));
    }
    day.setDate(day.getDate() + 1);
  }
  return total;
}

const requestsMe = (node, me) => Boolean(node && node.requestedReviewer && node.requestedReviewer.login === me);

// Team-only requests don't count. The createdAt fallback covers a request older than the timeline window.
function waitingSince(pull, me) {
  if (pull.isDraft) return null;
  if (!pull.reviewRequests.nodes.some(n => requestsMe(n, me))) return null;
  let since = 0;
  for (const item of pull.timelineItems.nodes) {
    if (!item.createdAt) continue;
    const at = Date.parse(item.createdAt);
    if (item.__typename === 'ReviewRequestedEvent' && requestsMe(item, me)) since = Math.max(since, at);
    else if (item.__typename === 'ReadyForReviewEvent') since = Math.max(since, at);
  }
  return since || Date.parse(pull.createdAt);
}

module.exports = { WORK_START_HOUR, WORK_END_HOUR, HOUR_MS, inWorkingHours, workingMs, waitingSince };

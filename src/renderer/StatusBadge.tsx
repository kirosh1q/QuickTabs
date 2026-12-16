import { describeAvailability } from "../shared/availability";
import type { SiteStatus } from "./useAvailability";
import Tooltip from "./Tooltip";

export default function StatusBadge({
  status,
  checking,
  timeoutMs,
}: {
  status?: SiteStatus;
  checking: boolean;
  timeoutMs: number;
}) {
  if (!status) {
    return checking ? (
      <Tooltip text="Проверяю доступность…">
        <span className="status status-checking">
          <i className="status-dot" />
        </span>
      </Tooltip>
    ) : null;
  }
  const { label, hint } = describeAvailability(status, timeoutMs);
  return (
    <Tooltip text={hint}>
      <span className={`status status-${status.state}${checking ? " rechecking" : ""}`}>
        <i className="status-dot" />
        <span className="status-label">{label}</span>
      </span>
    </Tooltip>
  );
}

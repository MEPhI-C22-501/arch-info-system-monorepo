import type { Priority } from '../api';
import { Icon } from './Icon';

export function PriorityLabel({ priority }: { priority?: Priority }) {
  if (!priority) return <>—</>;
  return <span className="priority-label" data-priority={priority.code}>
    <Icon name="flag" />{priority.name}
  </span>;
}

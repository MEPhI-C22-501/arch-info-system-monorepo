import type { Item } from '../api';
import { Icon } from './Icon';

export function EpicLink({ epic, open }: { epic: Pick<Item, 'id' | 'title'>; open: (id: string) => void }) {
  const label = `Эпик «${epic.title}»`;
  return <button type="button" className="epic-link" aria-label={label} title={label} onClick={event => {
    event.stopPropagation();
    open(epic.id);
  }}>
    <Icon name="workspace" /><span>{epic.title}</span>
  </button>;
}

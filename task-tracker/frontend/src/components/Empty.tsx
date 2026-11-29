import { Icon } from './Icon';

export function Empty({ text }: { text: string }) {
  return <div className="empty"><span><Icon name="inbox" /></span><p>{text}</p></div>;
}

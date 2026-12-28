import type { Input } from './input.ts';

export type MenuItem = {
  label: string;
  detail?: () => string;
  enabled?: () => boolean;
  act?: () => void;
  confirm?: string; // name of the action in the button hint
  icon?: () => string | undefined; // a picture of public/assets/ui
  group?: string; // a heading above this row
  panel?: () => Panel; // shown beside the list while the row is chosen
};

/** What is told about the chosen row. Plain data. */
export type Panel = {
  icon?: string;
  name: string;
  kind?: string;
  note?: string;
  change?: { now: string; value: string };
  lines?: { label: string; value: string; mark?: 'better' | 'worse'; now?: string }[];
};

/** A list to pick from with a gamepad or keys. It knows nothing about how it is drawn: see ui/menu-view.ts. */
export class Menu {
  readonly title: () => string;
  readonly items: MenuItem[];
  readonly pauses: boolean;
  private close: () => void;
  index = 0;

  constructor(title: () => string, items: MenuItem[], close: () => void, pauses = false) {
    this.title = title;
    this.items = items;
    this.close = close;
    this.pauses = pauses;
  }

  step(input: Input): void {
    this.index = (this.index + input.menuStep() + this.items.length) % this.items.length;
    if (input.pressed('back')) return this.close();
    const item = this.items[this.index];
    if (input.pressed('interact') && (item.enabled?.() ?? true)) item.act?.();
  }
}

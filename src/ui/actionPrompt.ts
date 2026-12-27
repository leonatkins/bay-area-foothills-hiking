import { ActionPromptItem } from '../types';

/**
 * Minimal bottom-right contextual Action Prompt — the sole non-diegetic screen element.
 * Renders understated key + action labels with zero HUD clutter or crosshair.
 */
export class ActionPromptUI {
  private readonly containerEl = document.getElementById('action-prompt')!;
  private readonly noteEl = document.getElementById('action-note')!;
  private lastSignature = '';
  private noteTimer: number | null = null;

  public setActions(items: ActionPromptItem[]): void {
    const sig = items.map((i) => `${i.key}:${i.label}:${i.primary ? 1 : 0}`).join('|');
    if (sig === this.lastSignature) return;
    this.lastSignature = sig;

    this.containerEl.innerHTML = '';
    for (const item of items) {
      const row = document.createElement('div');
      row.className = item.primary ? 'prompt-row primary' : 'prompt-row';

      const keyEl = document.createElement('span');
      keyEl.className = 'prompt-key';
      keyEl.textContent = item.key;

      const labelEl = document.createElement('span');
      labelEl.className = 'prompt-label';
      labelEl.textContent = item.label;

      row.appendChild(labelEl);
      row.appendChild(keyEl);
      this.containerEl.appendChild(row);
    }
  }

  public showSubtleNote(text: string): void {
    this.noteEl.textContent = text;
    this.noteEl.classList.remove('hidden');
    if (this.noteTimer !== null) window.clearTimeout(this.noteTimer);
    this.noteTimer = window.setTimeout(() => {
      this.noteEl.classList.add('hidden');
      this.noteTimer = null;
    }, 2400);
  }
}

import { TrailDefinition } from '../types';

export class TrailheadMenuUI {
  private readonly modalEl = document.getElementById('trailhead-modal')!;
  private readonly gridEl = document.getElementById('trailhead-grid')!;
  private readonly searchEl = document.getElementById('trailhead-search') as HTMLInputElement;
  private readonly closeBtn = document.getElementById('btn-close-trailheads')!;

  private trails: TrailDefinition[];
  private activeTrailId: string;
  private onSelect: (trail: TrailDefinition) => void;
  private onClose: () => void;

  constructor(
    trails: TrailDefinition[],
    activeTrailId: string,
    onSelect: (trail: TrailDefinition) => void,
    onClose: () => void
  ) {
    this.trails = trails;
    this.activeTrailId = activeTrailId;
    this.onSelect = onSelect;
    this.onClose = onClose;

    this.closeBtn.addEventListener('click', () => this.onClose());
    this.modalEl.addEventListener('click', (e) => {
      if (e.target === this.modalEl) this.onClose();
    });
    this.searchEl.addEventListener('input', () => this.render());

    this.render();
  }

  public isOpen(): boolean {
    return !this.modalEl.classList.contains('hidden');
  }

  public open(activeTrailId: string): void {
    this.activeTrailId = activeTrailId;
    this.searchEl.value = '';
    this.render();
    this.modalEl.classList.remove('hidden');
    window.setTimeout(() => this.searchEl.focus(), 40);
  }

  public close(): void {
    this.modalEl.classList.add('hidden');
  }

  private render(): void {
    const query = this.searchEl.value.trim().toLowerCase();
    const filtered = this.trails.filter((t) => {
      if (!query) return true;
      return (
        t.name.toLowerCase().includes(query) ||
        t.shortName.toLowerCase().includes(query) ||
        t.region.toLowerCase().includes(query) ||
        t.city.toLowerCase().includes(query) ||
        t.biome.label.toLowerCase().includes(query) ||
        t.description.toLowerCase().includes(query)
      );
    });

    this.gridEl.innerHTML = '';

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-search';
      empty.textContent = `No Bay Area trails matching "${this.searchEl.value}".`;
      this.gridEl.appendChild(empty);
      return;
    }

    for (const trail of filtered) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'trailhead-card';
      card.dataset.trailId = trail.id;
      const isActive = trail.id === this.activeTrailId;
      if (isActive) card.classList.add('active');

      const diffClass = trail.difficulty.toLowerCase();
      card.innerHTML = `
        <div class="card-top">
          <span class="biome-tag" style="--biome-accent: ${trail.biome.accentColor}">
            <i class="biome-dot"></i>${trail.biome.label}
          </span>
          <span class="diff-tag ${diffClass}">${trail.difficulty}</span>
        </div>
        <div class="card-title-row">
          <h3>${trail.name}</h3>
          ${isActive ? '<span class="current-pill">Current</span>' : ''}
        </div>
        <div class="card-region">${trail.region}</div>
        <p class="card-desc">${trail.description}</p>
        <div class="card-stats">
          <span><strong>${trail.distanceMiles.toFixed(1)}</strong> mi ${trail.isLoop ? 'loop' : 'out & back'}</span>
          <span><strong>+${trail.elevationGainFt.toLocaleString()}</strong> ft</span>
          <span><strong>${trail.landmarks.length}</strong> landmarks</span>
        </div>
        <div class="card-cta">${isActive ? 'Teleport to Trailhead' : 'Teleport to Trailhead →'}</div>
      `;

      card.addEventListener('click', () => {
        this.onSelect(trail);
      });

      this.gridEl.appendChild(card);
    }
  }
}

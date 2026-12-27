import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { blocked, nextOwners, gates, sampleChanges, selectChanges, states, status, transition } from './workflow.mjs';

type Release = ReturnType<typeof sampleChanges>[number];
type Action = Parameters<typeof transition>[1];

@Component({
  selector: 'app-root',
  standalone: true,
  templateUrl: './app.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ReleaseDesk {
  readonly queue = signal(sampleChanges());
  readonly filters = states;
  readonly filter = signal('All');
  readonly selectedId = signal(this.queue()[0].id);
  readonly visible = computed(() => selectChanges(this.queue(), this.filter()));
  readonly active = computed(() => this.visible().find(row => row.id === this.selectedId()) ?? this.visible()[0]);
  readonly approved = computed(() => this.count('Approved'));
  readonly totalChecks = computed(() => this.queue().reduce((n, row) => n + gates(row).length, 0));
  readonly completed = computed(() => this.queue().reduce((n, row) => n + row.done.length, 0));
  readonly notice = signal('');
  readonly status = status;
  readonly gates = gates;
  readonly blocked = blocked;
  readonly nextOwners = nextOwners;

  count(filter: string): number {
    return selectChanges(this.queue(), filter).length;
  }

  chooseFilter(filter: string): void {
    this.filter.set(filter);
    this.selectedId.set(this.visible()[0]?.id ?? '');
    this.notice.set(this.visible().length + ' changes shown.');
  }

  choose(row: Release): void {
    this.selectedId.set(row.id);
    this.notice.set(row.title + ' selected. ' + status(row) + '.');
  }

  update(row: Release, action: Action, key?: string): void {
    if (this.queue().find(change => change.id === row.id) !== row) {
      this.notice.set('Evidence has changed. Check the current version before acting.');
      return;
    }
    const changed = transition(row, action, key);
    this.queue.update(rows => rows.map(item => item.id === changed.id ? changed : item));
    // Keep the item visible when its new status no longer fits the filter.
    const resetFilter = this.filter() !== 'All' && status(changed) !== this.filter();
    if (resetFilter) this.filter.set('All');
    this.notice.set(changed.title + ' · ' + status(changed) + '.'
      + (row.approved ? ' Previous approval cleared.' : '')
      + (resetFilter ? ' Showing all changes.' : ''));
  }

  reset(): void {
    this.queue.set(sampleChanges());
    this.chooseFilter('All');
    this.notice.set('Sample changes restored.');
  }
}

bootstrapApplication(ReleaseDesk).catch(error => console.error(error));

import { DecimalPipe } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Subscription } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { DashboardStore } from '../../data/dashboard-store.service';

interface PipelineStages {
  barcodeCoded: number;
  allotted: number;
  receivedAfterEval: number;
  flap: { scannedImported: number; available: boolean };
  omr: { scannedImported: number };
  award: { scannedImported: number };
}

interface StatusResponse {
  year: string;
  level: string;
  stages: PipelineStages;
}

interface StageChip {
  step: number;
  label: string;
  value: number;
  tone: 'base' | 'ok' | 'mid' | 'scan' | 'warn';
}

const indian = new Intl.NumberFormat('en-IN');

/** Overview card: copy barcode → allot → scan pipeline summary. */
@Component({
  selector: 'app-copy-scan-status-card',
  imports: [DecimalPipe],
  templateUrl: './copy-scan-status-card.component.html',
  styleUrl: './copy-scan-status-card.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class CopyScanStatusCardComponent {
  private readonly http = inject(HttpClient);
  private statusSub?: Subscription;

  protected readonly year = inject(DashboardStore).year;
  protected readonly stages = signal<PipelineStages | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal(false);

  protected readonly chips = computed((): StageChip[] => {
    const s = this.stages();
    if (!s) return [];
    return [
      { step: 1, label: 'Barcode', value: s.barcodeCoded, tone: 'base' },
      { step: 2, label: 'Allotted', value: s.allotted, tone: 'ok' },
      { step: 3, label: 'Received', value: s.receivedAfterEval, tone: 'mid' },
      { step: 4, label: 'Flap', value: s.flap.available ? s.flap.scannedImported : 0, tone: 'scan' },
      { step: 5, label: 'OMR', value: s.omr.scannedImported, tone: 'scan' },
      { step: 6, label: 'Award', value: s.award.scannedImported, tone: 'warn' }
    ];
  });

  protected readonly headline = computed(() => {
    const s = this.stages();
    if (!s) return null;
    return {
      coded: indian.format(s.barcodeCoded),
      allotted: indian.format(s.allotted),
      omr: indian.format(s.omr.scannedImported),
      award: indian.format(s.award.scannedImported)
    };
  });

  constructor() {
    effect(() => {
      const year = this.year();
      untracked(() => this.loadStatus(year));
    });
  }

  private loadStatus(year: string): void {
    this.statusSub?.unsubscribe();
    this.loading.set(true);
    const params = new HttpParams().set('year', year).set('level', 'all');
    this.statusSub = this.http.get<StatusResponse>(`${environment.apiUrl}/dashboard/copy-scan-status`, { params }).subscribe({
      next: (res) => {
        this.stages.set(res.stages);
        this.loading.set(false);
        this.error.set(false);
      },
      error: () => {
        this.stages.set(null);
        this.loading.set(false);
        this.error.set(true);
      }
    });
  }
}

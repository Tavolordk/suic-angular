import { Component, computed, inject } from '@angular/core';
import { ReportQueue } from '../features/search/data-access/report-queue.service';

@Component({
  selector: 'app-report-panel',
  standalone: true,
  templateUrl: './report-panel.html',
  styleUrl: './report-panel.scss'
})
export class ReportPanel {
  readonly queue = inject(ReportQueue);
  readonly ready = computed(() => this.queue.jobs().filter(job => job.personReportFileAvailable()).length);
}

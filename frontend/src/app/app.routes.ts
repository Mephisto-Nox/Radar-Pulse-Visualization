import { Routes } from '@angular/router';
import { LiveDashboardPage } from './live-dashboard-page';
import { StartPage } from './start-page';
import { AoaPage } from './aoa-page';
import { PulseDetailPage } from './pulse-detail-page';
import { IntegratedLivePage } from './integrated-live-page';

export const routes: Routes = [
	{ path: '', pathMatch: 'full', redirectTo: 'integrated' },
	{ path: 'start', component: StartPage },
	{ path: 'dashboard', pathMatch: 'full', redirectTo: 'waterfall' },
	{ path: 'waterfall', component: LiveDashboardPage },
	{ path: 'aoa', component: AoaPage },
	{ path: 'pulse-detail', component: PulseDetailPage },
	{ path: 'integrated', component: IntegratedLivePage },
	{ path: '**', redirectTo: 'start' },
];

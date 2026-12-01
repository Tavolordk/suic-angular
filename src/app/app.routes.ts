import { Routes } from '@angular/router';
import { authGuard } from './core/auth/auth.guard';
import { publicGuard } from './core/auth/public.guard';
import { twoFactorGuard } from './core/auth/two-factor.guard';

export const routes: Routes = [
  {
    path: 'login',
    canActivate: [publicGuard],
    loadComponent: () =>
      import('./features/auth/pages/login-page/login-page').then(
        (m) => m.LoginPage
      )
  },
  {
    path: 'autenticacion',
    canActivate: [twoFactorGuard],
    loadComponent: () =>
      import('./features/auth/pages/two-step-auth-page/two-step-auth-page').then(
        (m) => m.TwoStepAuthPage
      )
  },
  {
    path: 'dashboard',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/dashboard/pages/dashboard-page/dashboard-page').then(
        (m) => m.DashboardPage
      )
  },
  {
    path: 'administracion',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/administration/pages/administration-page/administration-page').then(
        (m) => m.AdministrationPage
      )
  },
  {
    path: 'busqueda',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/search/pages/search-page/search-page').then(
        (m) => m.SearchPage
      )
  },
  {
    path: 'grafo',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/graph/pages/graph-page/graph-page').then(
        (m) => m.GraphPage
      )
  },
  {
    path: 'perfil-consolidado',
    canActivate: [authGuard],
    loadComponent: () =>
      import(
        './features/profile-consolidation/pages/profile-consolidation-page/profile-consolidation-page'
      ).then((m) => m.ProfileConsolidationRoute)
  },
  {
    path: 'detalle-persona',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/person-detail/pages/person-detail-page/person-detail-page').then(
        (m) => m.PersonDetailPage
      )
  },
  {
    path: 'investigaciones',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/investigations/pages/investigations-page/investigations-page').then(
        (m) => m.InvestigationsPage
      )
  },
  {
    path: 'lineas-investigacion',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./pages/lineas-investigacion/lineas-investigacion.component')
        .then((component) => component.LineasInvestigacionComponent),
  },
  {
    path: '',
    pathMatch: 'full',
    redirectTo: 'login'
  },
  {
    path: '**',
    redirectTo: 'login'
  }
];

import { Injectable, inject } from '@angular/core';
import { AuthService } from '../../auth/auth.service';

/** Indicador temporal de UI. No controla permisos ni cambia la solicitud de consolidación. */
@Injectable({ providedIn: 'root' })
export class ProfileVisibilityPreview {
  private readonly auth = inject(AuthService);
  private readonly overrides = new Map<string, boolean>();

  private key(profileId?: string | null): string | null {
    const id = profileId?.trim();
    if (!id) return null;
    return 'spm.visibility.preview.' + JSON.stringify([this.auth.accountNumber(), id]);
  }

  isPublic(profileId?: string | null): boolean {
    const key = this.key(profileId);
    if (!key) return true;
    const current = this.overrides.get(key);
    if (current !== undefined) return current;
    try {
      return sessionStorage.getItem(key) !== 'private';
    } catch {
      return true;
    }
  }

  remember(profileId: string, isPublic: boolean): void {
    const key = this.key(profileId);
    if (!key) return;
    this.overrides.set(key, isPublic);
    try {
      if (isPublic) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, 'private');
    } catch {
      // Si el navegador impide usar sessionStorage, se conserva en memoria.
    }
  }
}

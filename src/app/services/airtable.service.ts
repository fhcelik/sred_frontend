import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';

@Injectable({
  providedIn: 'root'
})
export class AirtableService {

  private apiUrl =
    'http://localhost:3000/api/airtable';
  private scraperApiUrl =
    'http://localhost:3000/api/airtable-scraper';

  constructor(
    private http: HttpClient
  ) {}

  getBases() {
    return this.http.get<any>(
      `${this.apiUrl}/providers`
    );
  }

  getEntities() {
    return this.http.get<any>(
      `${this.apiUrl}/entities`
    );
  }

  getEntityValues(
    entityType: string,
    options?: {
      pageSize?: number;
      offset?: string;
      search?: string;
    }
  ) {
    let params = new HttpParams();

    const pageSize = options?.pageSize;
    if (typeof pageSize === 'number' && Number.isFinite(pageSize) && pageSize > 0) {
      params = params.set('pageSize', String(pageSize));
    }

    const offset = String(options?.offset || '').trim();
    if (offset) {
      params = params.set('offset', offset);
    }

    const search = String(options?.search || '').trim();
    if (search) {
      params = params.set('search', search);
    }

    return this.http.get<any>(
      `${this.apiUrl}/entities/type/${encodeURIComponent(entityType)}/values`,
      { params }
    );
  }

  getEntityValuesByName(
    entityName: string,
    options?: {
      pageSize?: number;
      offset?: string;
      search?: string;
    }
  ) {
    let params = new HttpParams();

    const pageSize = options?.pageSize;
    if (typeof pageSize === 'number' && Number.isFinite(pageSize) && pageSize > 0) {
      params = params.set('pageSize', String(pageSize));
    }

    const offset = String(options?.offset || '').trim();
    if (offset) {
      params = params.set('offset', offset);
    }

    const search = String(options?.search || '').trim();
    if (search) {
      params = params.set('search', search);
    }

    return this.http.get<any>(
      `${this.apiUrl}/entities/${encodeURIComponent(entityName)}/values`,
      { params }
    );
  }

  syncRevisions(payload: {
    mfaCode?: string;
  }) {
    return this.http.post<any>(
      `${this.scraperApiUrl}/sync-revisions`,
      payload
    );
  }

  syncOauth() {
    return this.http.post<any>(
      `${this.apiUrl}/sync`,
      {}
    );
  }

  getOauthUrl() {
    return this.http.get<any>(
      `${this.apiUrl}/oauth/url`
    );
  }

}

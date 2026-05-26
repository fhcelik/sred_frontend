import { Component, HostListener, NgZone, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

import { MatInputModule } from '@angular/material/input';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatButtonModule } from '@angular/material/button';
import { AgGridAngular } from 'ag-grid-angular';

import {
  ColDef,
  ModuleRegistry,
  AllCommunityModule
} from 'ag-grid-community';

import { TicketService } from '../../services/ticket.service';
import { AirtableService } from '../../services/airtable.service';

ModuleRegistry.registerModules([AllCommunityModule]);

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    MatToolbarModule,
    MatFormFieldModule,
    MatSelectModule,
    MatInputModule,
    MatButtonModule,
    AgGridAngular,
    MatProgressSpinnerModule
  ],
  templateUrl: './dashboard.component.html',
  styleUrls: ['./dashboard.component.scss']
})
export class DashboardComponent implements OnInit {
  private readonly hiddenFieldNames = new Set([
    'Attachment Summary'
  ]);
  private readonly revisionsRawMapKey = '__revisionsRawMap';
  private readonly labelWordOverrides: Record<string, string> = {
    id: 'ID',
    ids: 'IDs',
    url: 'URL',
    urls: 'URLs',
    api: 'API',
    mfa: 'MFA',
    oauth: 'OAuth',
    ai: 'AI',
    qa: 'QA',
    sla: 'SLA',
    eta: 'ETA',
    ip: 'IP',
    uuid: 'UUID'
  };
  private readonly revisionDateCandidates = [
    'updatedat',
    'createdat',
    'modifiedat',
    'changedat',
    'timestamp',
    'datetime',
    'date',
    'time'
  ];
  private readonly revisionActorCandidates = [
    'updatedby',
    'createdby',
    'modifiedby',
    'changedby',
    'editor',
    'author',
    'assignee',
    'username',
    'user',
    'email',
    'name'
  ];
  private readonly revisionTransitionFromCandidates = [
    'old',
    'oldvalue',
    'previous',
    'previousvalue',
    'before',
    'from'
  ];
  private readonly revisionTransitionToCandidates = [
    'new',
    'newvalue',
    'current',
    'currentvalue',
    'after',
    'to'
  ];
  private readonly revisionFieldLabelOverrides: Record<string, string> = {
    old: 'Previous Value',
    oldvalue: 'Previous Value',
    previous: 'Previous Value',
    previousvalue: 'Previous Value',
    before: 'Previous Value',
    from: 'Previous Value',
    new: 'New Value',
    newvalue: 'New Value',
    current: 'Current Value',
    currentvalue: 'Current Value',
    after: 'New Value',
    to: 'New Value',
    updatedat: 'Changed At',
    createdat: 'Changed At',
    modifiedat: 'Changed At',
    changedat: 'Changed At',
    updatedby: 'Changed By',
    createdby: 'Changed By',
    modifiedby: 'Changed By',
    changedby: 'Changed By',
    field: 'Field',
    fieldname: 'Field',
    column: 'Field',
    columnname: 'Field'
  };
  private readonly friendlyLabelCache = new Map<string, string>();

  bases: any[] = [];

  entities: any[] = [];

  rowData: any[] = [];
  pageSize = 100;
  currentPage = 1;
  hasNextPage = false;
  nextOffsetToken: string | null = null;
  pageOffsets: string[] = [''];
  currentSearchText = '';

  isLoading = false;
  isSyncing = false;
  isOauthSyncing = false;
  isProviderConnecting = false;
  isAirtableConnected = false;
  syncStatusMessage = '';
  syncStatusError = false;

  selectedBase: any;

  selectedEntity: any;

  gridApi: any;

  columnDefs: ColDef[]=[];
  stableColumnOrder: string[] = [];

  currentFields: any[] = [];
  isRevisionsPopupOpen = false;
  revisionsPopupTitle = 'Revisions';
  revisionsPopupChangeCount = 0;
  revisionsPopupColumns: string[] = [];
  revisionsPopupRows: any[] = [];
  revisionsPopupItems: Array<{
    title: string;
    subtitle: string;
    fieldCount: number;
    fields: Array<{ label: string, value: string }>;
  }> = [];

  private fitGridColumns(delay = 0) {
    if (!this.gridApi) {
      return;
    }

    setTimeout(() => {
      if (!this.gridApi) {
        return;
      }

      try {
        this.gridApi.sizeColumnsToFit();
      } catch {
        // Ignore sizing errors while grid is initializing.
      }
    }, delay);
  }

  private parseConnectionFlag(value: any): boolean | null {
    if (typeof value === 'boolean') {
      return value;
    }

    if (typeof value === 'number') {
      if (value === 1) {
        return true;
      }

      if (value === 0) {
        return false;
      }
    }

    if (typeof value !== 'string') {
      return null;
    }

    const normalized = value.trim().toLowerCase();
    if (!normalized) {
      return null;
    }

    const connectedValues = new Set([
      'true',
      'connected',
      'available',
      'authorized',
      'authenticated',
      'active',
      'enabled',
      'ok',
      'yes'
    ]);
    const disconnectedValues = new Set([
      'false',
      'disconnected',
      'unavailable',
      'unauthorized',
      'unauthenticated',
      'inactive',
      'disabled',
      'error',
      'no'
    ]);

    if (connectedValues.has(normalized)) {
      return true;
    }

    if (disconnectedValues.has(normalized)) {
      return false;
    }

    return null;
  }

  private isAirtableProviderEntry(provider: any): boolean {
    if (typeof provider === 'string') {
      return provider.toLowerCase().includes('airtable');
    }

    if (!provider || typeof provider !== 'object') {
      return false;
    }

    const providerToken = [
      provider.provider,
      provider.name,
      provider.id,
      provider.slug,
      provider.key,
      provider.type
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    return providerToken.includes('airtable');
  }

  private resolveAirtableConnection(rawProviders: any[]): boolean {
    const airtableProvider = rawProviders.find((provider: any) =>
      this.isAirtableProviderEntry(provider)
    );

    if (!airtableProvider) {
      return false;
    }

    if (typeof airtableProvider === 'string') {
      return true;
    }

    const negativeKeys = [
      'unavailable',
      'isUnavailable',
      'disconnected',
      'isDisconnected',
      'disabled',
      'isDisabled'
    ];
    const positiveKeys = [
      'connected',
      'isConnected',
      'available',
      'isAvailable',
      'authorized',
      'isAuthorized',
      'authenticated',
      'isAuthenticated',
      'active',
      'isActive',
      'enabled',
      'isEnabled'
    ];

    for (const key of negativeKeys) {
      const parsedValue = this.parseConnectionFlag(airtableProvider[key]);
      if (parsedValue === true) {
        return false;
      }
    }

    for (const key of positiveKeys) {
      const parsedValue = this.parseConnectionFlag(airtableProvider[key]);
      if (parsedValue !== null) {
        return parsedValue;
      }
    }

    const statusValue = this.parseConnectionFlag(
      airtableProvider.status ?? airtableProvider.state
    );
    if (statusValue !== null) {
      return statusValue;
    }

    return true;
  }

  private loadProviders(selectDefaultBase = false) {
    this.airtableService
      .getBases()
      .subscribe({
        next: (data) => {
          const rawProviders = data.bases || data.providers || [];
          this.isAirtableConnected = this.resolveAirtableConnection(rawProviders);

          this.bases = rawProviders.map((base: any) => {
            if (typeof base === 'string') {
              return {
                id: base,
                name: base
              };
            }

            return {
              id: base?.id || base?.name || '',
              name: base?.name || base?.id || ''
            };
          });

          if (!this.bases.length) {
            this.selectedBase = null;
            this.entities = [];
            this.rowData = [];
            this.columnDefs = [];
            return;
          }

          const matchedSelectedBase = this.selectedBase
            ? this.bases.find((base: any) => (
              base.id === this.selectedBase.id ||
              base.name === this.selectedBase.name
            ))
            : null;

          if (matchedSelectedBase) {
            this.selectedBase = matchedSelectedBase;
          }

          if (selectDefaultBase && !this.selectedBase) {
            this.selectedBase = this.bases[0];
            this.onBaseChange(this.selectedBase);
          }
        },
        error: (error) => {
          console.error(error);
          this.isAirtableConnected = false;
        }
      });
  }

  private resolveOauthRedirectUrl(payload: any): string {
    if (typeof payload === 'string') {
      return payload.trim();
    }

    if (!payload || typeof payload !== 'object') {
      return '';
    }

    const candidateKeys = [
      'url',
      'oauthUrl',
      'authUrl',
      'redirectUrl',
      'loginUrl',
      'link'
    ];

    for (const key of candidateKeys) {
      const value = payload[key];
      if (typeof value === 'string' && value.trim()) {
        return value.trim();
      }
    }

    return '';
  }

  private resolveResponseRecords(data: any): any[] {
    if (Array.isArray(data)) {
      return data;
    }

    const values = data?.values;
    if (Array.isArray(values)) {
      return values;
    }

    const items = data?.items;
    if (Array.isArray(items)) {
      return items;
    }

    const rows = data?.rows;
    if (Array.isArray(rows)) {
      return rows;
    }

    return [];
  }

  private resolveNextOffsetToken(data: any): string | null {
    const offsetCandidates = [
      data?.offset,
      data?.nextOffset,
      data?.pagination?.offset,
      data?.pagination?.nextOffset,
      data?.meta?.offset,
      data?.meta?.nextOffset
    ];

    for (const candidate of offsetCandidates) {
      if (typeof candidate === 'string' && candidate.trim()) {
        return candidate.trim();
      }
    }

    return null;
  }

  private getSelectedEntityType(entity: any): string {
    return String(
      entity?.entityType ||
      entity?.type ||
      ''
    ).trim();
  }

  private getSelectedEntityName(entity: any): string {
    return String(
      entity?.name ||
      entity?.id ||
      ''
    ).trim();
  }

  private shouldUseEntityTypeEndpoint(entity: any): boolean {
    const entityType = this.getSelectedEntityType(entity).toLowerCase();
    return entityType === 'table';
  }

  private clearEntityPaginationState() {
    this.currentPage = 1;
    this.nextOffsetToken = null;
    this.pageOffsets = [''];
    this.hasNextPage = false;
  }

  private clearEntityTableState() {
    this.rowData = [];
    this.columnDefs = [];
    this.stableColumnOrder = [];
  }

  private loadFirstEntityPage() {
    this.clearEntityPaginationState();
    this.clearEntityTableState();
    this.loadEntityPage('', 1);
  }

  private handleEntityRequestFailure(error: any) {
    console.error(error);
    this.isLoading = false;
    this.clearEntityTableState();
    this.nextOffsetToken = null;
    this.hasNextPage = false;
  }

  private getEntityValuesRequest(offsetToken: string) {
    const requestOptions = {
      pageSize: this.pageSize,
      offset: offsetToken,
      search: this.currentSearchText
    };

    if (this.shouldUseEntityTypeEndpoint(this.selectedEntity)) {
      const entityType = this.getSelectedEntityType(this.selectedEntity);
      return this.airtableService.getEntityValues(entityType, requestOptions);
    }

    const entityName = this.getSelectedEntityName(this.selectedEntity);
    return this.airtableService.getEntityValuesByName(entityName, requestOptions);
  }

  private getEntitySelectionToken(entity: any): string {
    return String(
      entity?.id ||
      entity?.name ||
      ''
    ).trim();
  }

  private normalizeRows(records: any[]): any[] {
    return records.map(
      (record: any) => {
        const sourceFields =
          record && typeof record === 'object' && 'fields' in record
            ? record.fields
            : record;

        const normalizedFields = Object.entries(sourceFields || {}).reduce(
          (acc: any, [key, value]: [string, any]) => {
            if (this.hiddenFieldNames.has(key)) {
              return acc;
            }

            if (this.isRevisionsFieldName(key)) {
              const currentMap = acc[this.revisionsRawMapKey] || {};
              acc[this.revisionsRawMapKey] = {
                ...currentMap,
                [key]: value
              };
              acc[key] = this.getRevisionsButtonLabel(value);
              return acc;
            }

            acc[key] = this.normalizeCellValue(value);
            return acc;
          },
          {}
        );

        if (normalizedFields[this.revisionsRawMapKey]) {
          Object.defineProperty(
            normalizedFields,
            this.revisionsRawMapKey,
            {
              value: normalizedFields[this.revisionsRawMapKey],
              enumerable: false
            }
          );
        }

        return normalizedFields;
      }
    );
  }

  private updateColumnDefs(entity: any, normalizedRows: any[]) {
    if (normalizedRows.length === 0) {
      if (this.stableColumnOrder.length === 0) {
        this.columnDefs = [];
      }
      return;
    }

    const entityFieldNames = (entity.fields || [])
      .filter((field: any) => field?.name)
      .filter((field: any) => !this.hiddenFieldNames.has(field.name))
      .filter((field: any) => field.type !== 'aiText')
      .map((field: any) => field.name);

    const rowKeys = Array.from(
      new Set(
        normalizedRows.flatMap((row: any) => Object.keys(row || {}))
      )
    );

    const orderedKeys = [
      ...entityFieldNames,
      ...rowKeys.filter((key: string) => !entityFieldNames.includes(key))
    ];

    if (this.stableColumnOrder.length === 0) {
      this.stableColumnOrder = [...orderedKeys];
    } else {
      const additionalKeys = orderedKeys.filter(
        (key: string) => !this.stableColumnOrder.includes(key)
      );
      if (additionalKeys.length > 0) {
        this.stableColumnOrder = [
          ...this.stableColumnOrder,
          ...additionalKeys
        ];
      }
    }

    this.columnDefs = this.stableColumnOrder.map((key: string) => {
      if (this.isRevisionsFieldName(key)) {
        return {
          field: key,
          headerName: this.humanizeColumnName(key),
          sortable: false,
          filter: false,
          resizable: true,
          minWidth: 190,
          cellRenderer: (params: any) => this.createRevisionsButtonCell(params),
          cellRendererParams: {
            suppressMouseEventHandling: () => true
          }
        };
      }

      return {
        field: key,
        headerName: this.humanizeColumnName(key),
        sortable: true,
        filter: true,
        resizable: true,
        valueFormatter: (params: any) =>
          this.formatDisplayValue(params?.value)
      };
    });
  }

  private loadEntityPage(offsetToken: string, pageNumber: number) {
    if (!this.selectedEntity) {
      return;
    }

    const normalizedPage = Math.max(1, Math.trunc(pageNumber));
    const entitySelectionToken = this.getEntitySelectionToken(this.selectedEntity);
    const normalizedOffset = String(offsetToken || '').trim();
    if (!entitySelectionToken) {
      return;
    }

    this.isLoading = true;

    this.getEntityValuesRequest(normalizedOffset)
      .subscribe({
        next: (data: any) => {
          const records = this.resolveResponseRecords(data);
          const normalizedRows = this.normalizeRows(records);

          this.rowData = normalizedRows;
          this.updateColumnDefs(this.selectedEntity, normalizedRows);
          this.currentPage = normalizedPage;
          this.nextOffsetToken = this.resolveNextOffsetToken(data);
          this.hasNextPage = Boolean(this.nextOffsetToken);

          if (this.gridApi) {
            this.gridApi.setGridOption(
              'quickFilterText',
              this.currentSearchText
            );
          }

          this.isLoading = false;
          this.fitGridColumns();
          this.fitGridColumns(75);
        },
        error: (error) => {
          this.handleEntityRequestFailure(error);
        }
      });
  }

  goToPreviousPage() {
    if (this.currentPage <= 1 || this.isLoading) {
      return;
    }

    const targetPage = this.currentPage - 1;
    const previousOffset = this.pageOffsets[targetPage - 1] || '';
    this.loadEntityPage(previousOffset, targetPage);
  }

  goToNextPage() {
    if (!this.hasNextPage || this.isLoading) {
      return;
    }

    const nextPage = this.currentPage + 1;
    const nextOffset = this.nextOffsetToken || '';
    this.pageOffsets[nextPage - 1] = nextOffset;
    this.loadEntityPage(nextOffset, nextPage);
  }

  getPaginationSummaryText(): string {
    const pageCountText = `${this.rowData.length} ${
      this.rowData.length === 1 ? 'record' : 'records'
    }`;
    return `Page ${this.currentPage} (${pageCountText})`;
  }

  private humanizeColumnName(rawName: string): string {
    const source = String(rawName || '').trim();
    if (!source) {
      return '';
    }

    const cached = this.friendlyLabelCache.get(source);
    if (cached) {
      return cached;
    }

    const normalized = source
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/[_\-.]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const friendly = normalized
      .split(' ')
      .map((word: string) => {
        const lowerWord = word.toLowerCase();
        if (this.labelWordOverrides[lowerWord]) {
          return this.labelWordOverrides[lowerWord];
        }

        if (/^\d+$/.test(word)) {
          return word;
        }

        return lowerWord.charAt(0).toUpperCase() + lowerWord.slice(1);
      })
      .join(' ');

    this.friendlyLabelCache.set(source, friendly);
    return friendly;
  }

  private tryFormatDateString(value: string): string | null {
    const isoLikePattern =
      /^\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+\-]\d{2}:?\d{2})?)?$/;

    if (!isoLikePattern.test(value)) {
      return null;
    }

    const normalized = value.includes(' ') && !value.includes('T')
      ? value.replace(' ', 'T')
      : value;

    const date = new Date(normalized);
    if (Number.isNaN(date.getTime())) {
      return null;
    }

    const hasTime = /[T\s]\d{2}:\d{2}/.test(value);
    if (hasTime) {
      return new Intl.DateTimeFormat(
        'en-US',
        {
          dateStyle: 'medium',
          timeStyle: 'short'
        }
      ).format(date);
    }

    return new Intl.DateTimeFormat(
      'en-US',
      {
        dateStyle: 'medium'
      }
    ).format(date);
  }

  private formatDisplayValue(value: any): string {
    if (value === null || value === undefined || value === '') {
      return '—';
    }

    if (typeof value === 'boolean') {
      return value ? 'Yes' : 'No';
    }

    if (typeof value === 'number') {
      return Number.isFinite(value)
        ? value.toLocaleString('en-US')
        : String(value);
    }

    const normalized = this.normalizeCellValue(value);

    if (normalized === null || normalized === undefined || normalized === '') {
      return '—';
    }

    if (typeof normalized === 'boolean') {
      return normalized ? 'Yes' : 'No';
    }

    if (typeof normalized === 'number') {
      return Number.isFinite(normalized)
        ? normalized.toLocaleString('en-US')
        : String(normalized);
    }

    const stringValue = String(normalized).trim();
    if (!stringValue) {
      return '—';
    }

    if (
      (stringValue.startsWith('{') && stringValue.endsWith('}')) ||
      (stringValue.startsWith('[') && stringValue.endsWith(']'))
    ) {
      try {
        return JSON.stringify(JSON.parse(stringValue), null, 2);
      } catch {
        // Keep original string when not valid JSON.
      }
    }

    const formattedDate = this.tryFormatDateString(stringValue);
    if (formattedDate) {
      return formattedDate;
    }

    return stringValue;
  }

  private normalizeKeyForMatch(key: string): string {
    return String(key || '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  }

  private pickRevisionMetaValue(
    row: any,
    candidates: string[]
  ): string {
    const rawValue = this.pickObjectValueByCandidates(row, candidates);
    if (rawValue === undefined) {
      return '';
    }

    const displayValue = this.formatDisplayValue(rawValue);
    return displayValue !== '—'
      ? displayValue
      : '';
  }

  private pickObjectValueByCandidates(source: any, candidates: string[]): any {
    const entries = Object.entries(source || {});

    for (const candidate of candidates) {
      const matchedEntry = entries.find(([key]) => {
        const normalizedKey = this.normalizeKeyForMatch(key);
        return (
          normalizedKey === candidate ||
          normalizedKey.endsWith(candidate) ||
          normalizedKey.includes(candidate)
        );
      });

      if (matchedEntry) {
        return matchedEntry[1];
      }
    }

    return undefined;
  }

  private humanizeRevisionFieldLabel(rawName: string): string {
    const normalizedKey = this.normalizeKeyForMatch(rawName);
    if (this.revisionFieldLabelOverrides[normalizedKey]) {
      return this.revisionFieldLabelOverrides[normalizedKey];
    }

    return this.humanizeColumnName(rawName);
  }

  private formatRevisionTransitionValue(value: any): string | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }

    const previousValue = this.pickObjectValueByCandidates(
      value,
      this.revisionTransitionFromCandidates
    );
    const nextValue = this.pickObjectValueByCandidates(
      value,
      this.revisionTransitionToCandidates
    );

    if (previousValue === undefined && nextValue === undefined) {
      return null;
    }

    const previousDisplay = this.formatDisplayValue(previousValue);
    const nextDisplay = this.formatDisplayValue(nextValue);

    return `${previousDisplay} -> ${nextDisplay}`;
  }

  private collectRevisionFields(
    label: string,
    value: any,
    output: Array<{ label: string, value: string }>
  ) {
    if (value === null || value === undefined || value === '') {
      output.push({
        label,
        value: '—'
      });
      return;
    }

    if (Array.isArray(value)) {
      if (value.length === 0) {
        output.push({
          label,
          value: '—'
        });
        return;
      }

      const hasNestedValues = value.some(
        (item: any) => item && typeof item === 'object'
      );

      if (!hasNestedValues) {
        const joinedValue = value
          .map((item: any) => this.formatDisplayValue(item))
          .filter((item: string) => item !== '—')
          .join(', ');

        output.push({
          label,
          value: joinedValue || '—'
        });
        return;
      }

      value.forEach((item: any, index: number) => {
        this.collectRevisionFields(
          `${label} ${index + 1}`,
          item,
          output
        );
      });
      return;
    }

    if (value && typeof value === 'object') {
      const transitionValue = this.formatRevisionTransitionValue(value);
      if (transitionValue) {
        output.push({
          label,
          value: transitionValue
        });
        return;
      }

      const nestedEntries = Object.entries(value);

      if (!nestedEntries.length) {
        output.push({
          label,
          value: '—'
        });
        return;
      }

      nestedEntries.forEach(([nestedKey, nestedValue]: [string, any]) => {
        this.collectRevisionFields(
          `${label} • ${this.humanizeRevisionFieldLabel(nestedKey)}`,
          nestedValue,
          output
        );
      });
      return;
    }

    const displayValue = this.formatDisplayValue(value);
    output.push({
      label,
      value: displayValue
    });
  }

  private buildRevisionItemFields(row: any): Array<{ label: string, value: string }> {
    const output: Array<{ label: string, value: string }> = [];

    Object.entries(row || {}).forEach(([key, value]: [string, any]) => {
      this.collectRevisionFields(
        this.humanizeRevisionFieldLabel(key),
        value,
        output
      );
    });

    if (output.length > 0) {
      return output;
    }

    return [
      {
        label: 'Value',
        value: this.formatDisplayValue(row)
      }
    ];
  }

  private buildRevisionsPopupItems(rows: any[]): Array<{
    title: string;
    subtitle: string;
    fieldCount: number;
    fields: Array<{ label: string, value: string }>;
  }> {
    return rows.map((row: any, index: number) => {
      const fields = this.buildRevisionItemFields(row);
      const revisionDate = this.pickRevisionMetaValue(
        row,
        this.revisionDateCandidates
      );
      const revisionActor = this.pickRevisionMetaValue(
        row,
        this.revisionActorCandidates
      );

      const subtitleParts: string[] = [];
      if (revisionDate) {
        subtitleParts.push(revisionDate);
      }
      if (revisionActor) {
        subtitleParts.push(`By ${revisionActor}`);
      }

      return {
        title: `Change ${index + 1}`,
        subtitle: subtitleParts.join(' • '),
        fieldCount: fields.length,
        fields
      };
    });
  }

  private isRevisionsFieldName(fieldName: string): boolean {
    return /revision/i.test(fieldName);
  }

  private parseRevisionsValue(value: any): any[] {
    if (value === null || value === undefined || value === '') {
      return [];
    }

    let parsedValue = value;

    if (typeof parsedValue === 'string') {
      try {
        parsedValue = JSON.parse(parsedValue);
      } catch {
        return [parsedValue];
      }
    }

    if (Array.isArray(parsedValue)) {
      return parsedValue;
    }

    if (parsedValue && typeof parsedValue === 'object') {
      return [parsedValue];
    }

    return [parsedValue];
  }

  private getRevisionsButtonLabel(value: any): string {
    const count = this.parseRevisionsValue(value).length;
    return count > 0 ? `View Revisions (${count})` : 'View Revisions';
  }

  private createRevisionsButtonCell(params: any): HTMLElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = params.value || 'View Revisions';
    button.style.padding = '6px 10px';
    button.style.border = '1px solid #c4c9d6';
    button.style.borderRadius = '8px';
    button.style.background = '#f9fafe';
    button.style.color = '#1d4dbf';
    button.style.fontWeight = '600';
    button.style.cursor = 'pointer';

    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();

      const fieldName = String(params?.colDef?.field || '');
      const revisionsMap = params?.data?.[this.revisionsRawMapKey];
      const revisionsValue =
        revisionsMap && typeof revisionsMap === 'object' && fieldName in revisionsMap
          ? revisionsMap[fieldName]
          : null;

      this.ngZone.run(() => {
        this.openRevisionsPopup(revisionsValue, fieldName);
      });
    });

    return button;
  }

  private normalizeRevisionRowItem(item: any): any {
    if (item === null || item === undefined) {
      return {
        value: ''
      };
    }

    if (Array.isArray(item)) {
      return {
        value: item
      };
    }

    if (item && typeof item === 'object') {
      return item;
    }

    return {
      value: item
    };
  }

  private normalizeRevisionsRows(value: any): any[] {
    return this.parseRevisionsValue(value).map(
      (item: any) => this.normalizeRevisionRowItem(item)
    );
  }

  private buildRevisionsColumns(rows: any[]): string[] {
    if (!rows.length) {
      return ['value'];
    }

    const orderedKeys = rows.flatMap((row: any) => Object.keys(row || {}));
    return Array.from(new Set(orderedKeys));
  }

  private formatRevisionCell(value: any): string {
    return this.formatDisplayValue(value);
  }

  private normalizeCellValue(value: any): any {
    if (value === null || value === undefined) {
      return '';
    }

    if (Array.isArray(value)) {
      return value
        .map((item: any) => this.normalizeCellValue(item))
        .filter((item: any) => item !== '')
        .join(', ');
    }

    if (value && typeof value === 'object') {
      if ('name' in value && value.name) {
        return value.name;
      }

      if ('email' in value && value.email) {
        return value.email;
      }

      if ('value' in value) {
        return value.value ?? '';
      }

      if (value?.state === 'error') {
        return '';
      }

      return JSON.stringify(value);
    }

    return value;
  }

  constructor(
    private ngZone: NgZone,
    private ticketService: TicketService,
    private airtableService: AirtableService
  ) {}

  ngOnInit(): void {

    this.ticketService
      .getTickets()
      .subscribe((data) => {

        this.rowData = data;

      });

    this.loadProviders(true);

  }

  onBaseChange(base: any) {

    this.isLoading = true;

    this.selectedBase = base;

    this.airtableService
      .getEntities()
      .subscribe({

        next: (data) => {

          const rawEntities = data.entities || data.tables || [];

          this.entities = rawEntities.map((entity: any) => {
            if (typeof entity === 'string') {
              return {
                id: entity,
                name: entity,
                type: '',
                entityType: ''
              };
            }

            return {
              id: entity?.id || entity?.name || '',
              name: entity?.name || entity?.id || '',
              type: entity?.type || entity?.entityType || '',
              entityType: entity?.entityType || entity?.type || '',
              fields: entity?.fields || []
            };
          });

          if (this.entities.length > 0) {
            const defaultEntity = this.entities.find((item: any) =>
              String(item?.name || '').toLowerCase().includes('table')
            );

            if (defaultEntity) {
              this.selectedEntity = defaultEntity;
              this.onTableChange(this.selectedEntity);
            } else {
              this.selectedEntity = null;
              this.columnDefs = [];
              this.rowData = [];
              this.currentPage = 1;
              this.nextOffsetToken = null;
              this.pageOffsets = [''];
              this.hasNextPage = false;
            }
          } else {
            this.selectedEntity = null;
            this.columnDefs = [];
            this.rowData = [];
            this.currentPage = 1;
            this.nextOffsetToken = null;
            this.pageOffsets = [''];
            this.hasNextPage = false;
          }

          this.isLoading = false;

        },

        error: (error) => {

          console.error(error);

          this.isLoading = false;

        }

      });

  }

onTableChange(entity: any) {
  this.selectedEntity = entity;
  this.loadFirstEntityPage();

}

  onGridReady(params: any) {

    this.gridApi = params.api;

    this.fitGridColumns();

  }

  onSearch(event: any) {
    const previousSearch = this.currentSearchText;
    const value = String(event?.target?.value || '');
    this.currentSearchText = value;

    if (this.gridApi) {
      this.gridApi.setGridOption(
        'quickFilterText',
        value
      );
    }

    if (
      previousSearch.trim() &&
      !value.trim() &&
      this.selectedEntity
    ) {
      this.loadFirstEntityPage();
    }

  }

  onGridSizeChanged() {
    this.fitGridColumns();
  }

  onFirstDataRendered() {
    this.fitGridColumns();
  }

  @HostListener('window:resize')
  onWindowResize() {
    this.fitGridColumns(50);
  }

  onGridCellClicked(event: any) {
    const fieldName = String(event?.colDef?.field || '');

    if (!this.isRevisionsFieldName(fieldName)) {
      return;
    }

    const rowData = event?.data || {};
    const revisionsMap = rowData?.[this.revisionsRawMapKey];
    const revisionsValue =
      revisionsMap && typeof revisionsMap === 'object' && fieldName in revisionsMap
        ? revisionsMap[fieldName]
        : null;

    this.openRevisionsPopup(revisionsValue, fieldName);
  }

  openRevisionsPopup(value: any, fieldName = 'Revisions') {
    const rows = this.normalizeRevisionsRows(value);
    this.revisionsPopupChangeCount = rows.length;
    const baseTitle = this.humanizeColumnName(fieldName || 'Revisions');
    this.revisionsPopupTitle = this.revisionsPopupChangeCount > 0
      ? `${baseTitle} (${this.revisionsPopupChangeCount} ${
        this.revisionsPopupChangeCount === 1 ? 'change' : 'changes'
      })`
      : baseTitle;
    this.revisionsPopupRows = rows;
    this.revisionsPopupColumns = this.buildRevisionsColumns(rows);
    this.revisionsPopupItems = this.buildRevisionsPopupItems(rows);
    this.isRevisionsPopupOpen = true;
  }

  closeRevisionsPopup() {
    this.isRevisionsPopupOpen = false;
    this.revisionsPopupChangeCount = 0;
  }

  getRevisionCellDisplay(row: any, column: string): string {
    return this.formatRevisionCell(row?.[column]);
  }

  getFriendlyColumnName(column: string): string {
    return this.humanizeColumnName(column);
  }

  getRevisionFieldDisplayType(label: string): 'status' | 'assignee' | 'text' {
    const normalizedLabel = this.normalizeKeyForMatch(label);

    if (normalizedLabel.includes('status')) {
      return 'status';
    }

    if (
      normalizedLabel.includes('assignee') ||
      normalizedLabel.includes('owner') ||
      normalizedLabel.includes('user') ||
      normalizedLabel.includes('author') ||
      normalizedLabel.includes('editor')
    ) {
      return 'assignee';
    }

    return 'text';
  }

  getRevisionStatusClass(value: string): string {
    const normalizedValue = String(value || '').toLowerCase();

    if (
      normalizedValue.includes('closed') ||
      normalizedValue.includes('done') ||
      normalizedValue.includes('complete') ||
      normalizedValue.includes('resolved')
    ) {
      return 'status-success';
    }

    if (
      normalizedValue.includes('blocked') ||
      normalizedValue.includes('error') ||
      normalizedValue.includes('failed') ||
      normalizedValue.includes('reject') ||
      normalizedValue.includes('cancel')
    ) {
      return 'status-danger';
    }

    if (
      normalizedValue.includes('progress') ||
      normalizedValue.includes('pending') ||
      normalizedValue.includes('todo') ||
      normalizedValue.includes('review')
    ) {
      return 'status-warning';
    }

    return 'status-neutral';
  }

  getRevisionAssigneeInitial(value: string): string {
    const trimmedValue = String(value || '').trim();
    if (!trimmedValue) {
      return '?';
    }

    return trimmedValue.charAt(0).toUpperCase();
  }

  private isMfaResponse(response: any): boolean {
    const status = String(response?.status || '').toUpperCase();
    return Boolean(response?.requiresMfa) ||
      status === 'MFA_REQUIRED' ||
      status === 'MFA_INVALID';
  }

  private getSyncResponseMessage(response: any, fallback: string): string {
    const message = String(response?.message || '').trim();
    return message || fallback;
  }

  private promptForMfaCode(message: string): string | null {
    while (true) {
      const enteredMfaCode = window.prompt(message, '');
      if (enteredMfaCode === null) {
        return null;
      }

      const mfaCode = enteredMfaCode.trim();
      if (/^\d{6}$/.test(mfaCode)) {
        return mfaCode;
      }

      window.alert('Please enter a valid 6-digit MFA code.');
    }
  }

  private completeSyncSuccess(message: string) {
    this.syncStatusError = false;
    this.syncStatusMessage = message;
    this.isSyncing = false;
    this.refreshCurrentTableData();
  }

  private completeSyncFailure(message: string) {
    this.syncStatusError = true;
    this.syncStatusMessage = message;
    this.isSyncing = false;
  }

  private requestRevisionsSync(mfaCode?: string) {
    const payload: { mfaCode?: string } = {};
    if (mfaCode) {
      payload.mfaCode = mfaCode;
    }

    this.airtableService
      .syncRevisions(payload)
      .subscribe({
        next: (response: any) => {
          if (!this.isMfaResponse(response)) {
            const successMessage = this.getSyncResponseMessage(
              response,
              'Sync completed successfully.'
            );
            this.completeSyncSuccess(successMessage);
            return;
          }

          const mfaPromptMessage = this.getSyncResponseMessage(
            response,
            'Airtable MFA code required. Enter a fresh 6-digit code.'
          );
          const promptedMfaCode = this.promptForMfaCode(mfaPromptMessage);
          if (!promptedMfaCode) {
            this.completeSyncFailure('Sync cancelled: MFA code was not provided.');
            return;
          }

          this.syncStatusError = false;
          this.syncStatusMessage = 'Verifying MFA code and continuing sync...';
          this.requestRevisionsSync(promptedMfaCode);
        },
        error: (error) => {
          const errorResponse = error?.error;
          if (this.isMfaResponse(errorResponse)) {
            const mfaPromptMessage = this.getSyncResponseMessage(
              errorResponse,
              'Invalid or expired MFA code. Please enter a fresh 6-digit code.'
            );
            const promptedMfaCode = this.promptForMfaCode(mfaPromptMessage);
            if (!promptedMfaCode) {
              this.completeSyncFailure('Sync cancelled: MFA code was not provided.');
              return;
            }

            this.syncStatusError = false;
            this.syncStatusMessage = 'Verifying MFA code and continuing sync...';
            this.requestRevisionsSync(promptedMfaCode);
            return;
          }

          const message =
            errorResponse?.message ||
            error?.message ||
            'Sync failed. Please try again.';
          this.completeSyncFailure(message);
        }
      });
  }

  onSyncRevisions() {
    if (this.isSyncing) {
      return;
    }

    this.isSyncing = true;
    this.syncStatusMessage = '';
    this.syncStatusError = false;

    this.requestRevisionsSync();
  }

  onConnectAirtableProvider() {
    if (this.isAirtableConnected || this.isProviderConnecting) {
      return;
    }

    this.isProviderConnecting = true;
    this.syncStatusError = false;
    this.syncStatusMessage = 'Opening Airtable OAuth login...';

    this.airtableService
      .getOauthUrl()
      .subscribe({
        next: (response) => {
          const oauthLoginUrl = this.resolveOauthRedirectUrl(response);
          if (!oauthLoginUrl) {
            this.syncStatusError = true;
            this.syncStatusMessage =
              'Could not get OAuth URL from server. Please try again.';
            this.isProviderConnecting = false;
            return;
          }

          window.open(
            oauthLoginUrl,
            '_blank',
            'noopener,noreferrer'
          );

          this.syncStatusError = false;
          this.syncStatusMessage =
            'Complete login in the opened tab. If needed, click Connect Airtable again.';

          setTimeout(() => {
            this.isProviderConnecting = false;
            this.loadProviders(false);
          }, 1200);
        },
        error: (error) => {
          const message =
            error?.error?.message ||
            error?.message ||
            'Failed to get OAuth URL. Please try again.';

          this.syncStatusError = true;
          this.syncStatusMessage = message;
          this.isProviderConnecting = false;
        }
      });
  }

  onOauthSync() {
    if (this.isOauthSyncing) {
      return;
    }

    this.isOauthSyncing = true;
    this.syncStatusMessage = '';
    this.syncStatusError = false;

    this.airtableService
      .syncOauth()
      .subscribe({
        next: () => {
          this.syncStatusError = false;
          this.syncStatusMessage = 'OAuth sync completed successfully.';
          this.isOauthSyncing = false;
          this.loadProviders(false);
          this.refreshCurrentTableData();
        },
        error: (error) => {
          const message =
            error?.error?.message ||
            error?.message ||
            'OAuth sync failed. Please try again.';

          this.syncStatusError = true;
          this.syncStatusMessage = message;
          this.isOauthSyncing = false;
        }
      });
  }

  private refreshCurrentTableData() {
    if (this.selectedEntity) {
      const pageIndex = Math.max(1, this.currentPage);
      const pageOffset = this.pageOffsets[pageIndex - 1] || '';
      this.loadEntityPage(pageOffset, pageIndex);
      return;
    }

    if (this.selectedBase) {
      this.onBaseChange(this.selectedBase);
    }
  }

}

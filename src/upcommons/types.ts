/** The subset of DSpace REST shapes Colzes reads. */

export interface DSpaceMetadataValue {
  value: string;
  language?: string | null;
  authority?: string | null;
  confidence?: number;
  place?: number;
}

export interface DSpaceItem {
  uuid: string;
  name: string;
  handle: string;
  lastModified?: string;
  metadata: Record<string, DSpaceMetadataValue[] | undefined>;
}

export interface ExamSearchPage {
  items: DSpaceItem[];
  page: { number: number; size: number; totalPages: number; totalElements: number };
}

export interface DSpaceBundle {
  uuid: string;
  /** ORIGINAL, TEXT, THUMBNAIL, LICENSE, METADATA… */
  name: string;
  /** Its files, when the response embedded them. */
  _embedded?: { bitstreams?: { _embedded?: { bitstreams?: DSpaceBitstream[] } } };
}

export interface DSpaceBitstream {
  uuid: string;
  name: string;
  bundleName?: string;
  sizeBytes?: number;
}

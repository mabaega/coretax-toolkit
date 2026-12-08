/**
 * A single record from a CoreTax list endpoint (`Payload.Data[]`).
 *
 * The portal's API is undocumented, so only the fields this extension reads
 * are named; everything else is passed through untouched to raw exports.
 */
export interface CoreTaxRow {
  RecordId?: string;
  AggregateIdentifier?: string;
  DocumentFormAggregateIdentifier?: string;
  BuyerTaxpayerAggregateIdentifier?: string;
  SellerTaxpayerAggregateIdentifier?: string;
  TaxpayerAggregateIdentifier?: string;
  WithholdingslipsAggregateIdentifier?: string;
  TaxIdentificationNumber?: string;
  TaxInvoiceNumber?: string;
  ReturnNumber?: string;
  WithholdingSlipsNumber?: string;
  SellerTIN?: string;
  BuyerTIN?: string;
  LastUpdatedDate?: string;
  [field: string]: unknown;
}

/** Body of a list request as sent by the portal (PrimeNG lazy-table style). */
export interface ListRequestBody {
  Rows?: number;
  Filters?: ListFilter[];
  TaxpayerAggregateIdentifier?: string;
  [field: string]: unknown;
}

export interface ListFilter {
  PropertyName: string;
  Value: unknown;
  MatchMode: string;
  CaseSensitive?: boolean;
  AsString?: boolean;
}

/** Year / tax-period selection used by "fetch everything for a period" flows. */
export interface PeriodFilter {
  year: number;
  monthFrom: number;
  monthTo: number;
}

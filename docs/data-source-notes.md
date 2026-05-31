# Data Source Notes

## Confirmed sources

### Contract Notices Published on eTenders

- Publisher: Office of Government Procurement.
- Portal: `https://data.gov.ie/en_GB/dataset/contract-notices-published-on-etenders`
- Download: `https://assets.gov.ie/static/documents/7ba65f1b/Public_Procurement_Opendata_Dataset.csv`
- Format: CSV.
- Licence: Creative Commons Attribution 4.0.
- Coverage described by data.gov.ie: published competitions from 01/01/2013 to 31/12/2025 on the dataset page; the resource metadata currently says 01/01/2013 to 30/09/2025.
- Resource metadata says the data was last updated on 10 October 2025 and is intended to update quarterly.

This is the initial source configured in `config/sources.json`.

## Caveats

- The public CSV is described as covering tender notices, contract awards, procurement procedures, and supplier details, but the exact column names still need to be confirmed from the downloaded file before final adapter mappings are locked.
- The Public Service Data Catalogue lists `eTenders Contract Award Details` as a database of all contract award details created on eTenders, but marks it as not open data and with no API available. It is useful for context but is not configured as a downloadable v1 source.
- Direct eTenders notice pages are public, but scraping or HTML/PDF parsing should remain optional and isolated in a dedicated adapter if needed later.

## TODO field checks after first download

- Confirm notice identifier columns.
- Confirm contract award notice versus tender notice flags.
- Confirm buyer/contracting authority columns.
- Confirm supplier/winner columns.
- Confirm award value and currency columns.
- Confirm award/publication date columns.
- Confirm CPV columns and whether multiple CPVs are represented.

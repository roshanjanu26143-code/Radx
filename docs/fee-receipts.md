# Fee receipts

Code: `src/features/fees/receipt/`. Open Finance, Collect fees, Receipts, View.

- `content.ts` reads the saved receipt. `layout.ts` places every line in millimetres. The preview, the printer animation, the printed page and the PDF all draw that one result, so they cannot differ.
- A4, A5, A6 and custom sizes have a fixed page: letters get slightly smaller, then lines closer, and only then a second page is used. 80 mm and 58 mm rolls are as long as the content and print in black only.
- Printing uses a page of its own (`printPage` in `output.ts`) with `@page` set to the chosen size. The app and the animation are not part of it.
- A browser does not tell whether paper came out, so the texts say "the print window was opened", never "printed".
- The school's format is in `school_receipt_settings` (Admin writes with `save_receipt_settings`). Each computer also remembers the paper of its own printer until the school's format changes.
- `log_fee_receipt_output` writes one audit line, linked to the saved payment, for each print, download, share or save.
- Until migration `20261231090000_fee_receipt_format.sql` is applied everything works with the standard format, but the format cannot be saved and nothing is logged.
- The letters are Noto Sans (SIL Open Font License, `fonts/OFL.txt`), cut down to Latin letters and ₹. Other scripts use the computer's own fonts.

Tests: `npm run test:receipt` (all sizes, long names, twenty fees) and the receipt format part of `supabase/tests/pro-upgrade/10_tests.sql`.

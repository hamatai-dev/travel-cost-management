import type { MatchedAppExportRow } from "@/lib/importers/matchAppExportRows";
import type { ImportRow } from "./buildImportRows";

/**
 * 口座が合った行だけを、口座ごとにまとめた取込行にする。
 * 取込バッチ(import_batches)は口座1つに紐づくため、口座ごとに分けて投入する。
 * 口座が合わない行はここで落ちる(取り込まない)。
 */
export function buildAppExportImportRows(
  matched: MatchedAppExportRow[],
): Map<string, ImportRow[]> {
  const byAccount = new Map<string, ImportRow[]>();

  for (const m of matched) {
    if (!m.accountId || !m.dedupeHash) continue;
    const { row } = m;
    const rows = byAccount.get(m.accountId) ?? [];
    rows.push({
      accountId: m.accountId,
      date: row.date,
      merchant: row.merchant,
      memo: row.memo,
      amountOriginal: row.amountOriginal,
      currencyOriginal: row.currencyOriginal,
      amountJpy: row.amountJpy,
      country: row.country,
      // カテゴリが合わない行は null(未分類)。名前での引き直しはしない
      categoryId: m.categoryId,
      transactionType: row.transactionType,
      source: "csv_import",
      dedupeHash: m.dedupeHash,
    });
    byAccount.set(m.accountId, rows);
  }

  return byAccount;
}

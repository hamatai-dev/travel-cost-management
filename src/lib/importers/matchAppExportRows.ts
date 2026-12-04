import { computeDedupeHash } from "@/lib/transactions/dedupeHash";
import type { Account, Category } from "@/types/transaction";
import type { AppExportRow } from "./appExport";

export interface MatchedAppExportRow {
  row: AppExportRow;
  /** 合う口座が見つからなければ null(この行は取り込まない) */
  accountId: string | null;
  accountProblem?: string;
  /** カテゴリなし(未分類)・合わないときは null */
  categoryId: string | null;
  /** カテゴリ名が合わない理由。この行は未分類として取り込む */
  categoryProblem?: string;
  /** 取り込む行だけ持つ。既存の取込と同じ 口座+日付+金額+支払い先 のハッシュ */
  dedupeHash: string | null;
  /**
   * 同じファイルの中に、先にハッシュが同じ行があるときの、その行番号。
   * DBのユニーク制約で、この行は重複としてスキップされる。
   */
  duplicateOfRowNumber?: number;
}

type MatchableAccount = Pick<Account, "id" | "name">;
type MatchableCategory = Pick<Category, "id" | "name" | "kind" | "user_id">;

function findAccount(
  name: string,
  accounts: MatchableAccount[],
): { accountId: string } | { problem: string } {
  const hits = accounts.filter((a) => a.name.trim() === name);
  if (hits.length === 1) return { accountId: hits[0].id };
  if (hits.length === 0) return { problem: `口座「${name}」が見つかりません` };
  return { problem: `口座「${name}」が複数あり、どれか決められません` };
}

function findCategory(
  name: string | undefined,
  type: AppExportRow["transactionType"],
  categories: MatchableCategory[],
): { categoryId: string | null } | { problem: string } {
  if (!name) return { categoryId: null };

  const sameName = categories.filter((c) => c.name.trim() === name);
  if (sameName.length === 0) return { problem: `カテゴリ「${name}」が見つかりません` };

  const usable = sameName.filter((c) => c.kind === type || c.kind === "both");
  if (usable.length === 0) {
    const label = type === "income" ? "収入" : "支出";
    return { problem: `カテゴリ「${name}」は${label}には使えません` };
  }

  // 同じ名前なら、共通のカテゴリより自分で作ったカテゴリを優先する
  const own = usable.find((c) => c.user_id != null);
  return { categoryId: (own ?? usable[0]).id };
}

/**
 * 取り込む前に、各行の口座・カテゴリを既存のものと名前で突き合わせる。
 * 新しい口座・カテゴリは作らない。合わない行は理由を持たせて確認画面に出す。
 * - 口座が合わない行: 取り込まない(accountId が null)
 * - カテゴリが合わない行: 未分類として取り込む(categoryId が null)
 */
export function matchAppExportRows(
  rows: AppExportRow[],
  accounts: MatchableAccount[],
  categories: MatchableCategory[],
): MatchedAppExportRow[] {
  const firstRowByHash = new Map<string, number>();

  return rows.map((row) => {
    const account = findAccount(row.accountName, accounts);
    const category = findCategory(row.category, row.transactionType, categories);

    const matched: MatchedAppExportRow = {
      row,
      accountId: "accountId" in account ? account.accountId : null,
      accountProblem: "problem" in account ? account.problem : undefined,
      categoryId: "categoryId" in category ? category.categoryId : null,
      categoryProblem: "problem" in category ? category.problem : undefined,
      dedupeHash: null,
    };

    if (matched.accountId) {
      const hash = computeDedupeHash(
        matched.accountId,
        row.date,
        row.amountOriginal,
        row.merchant,
      );
      matched.dedupeHash = hash;
      const first = firstRowByHash.get(hash);
      if (first != null) matched.duplicateOfRowNumber = first;
      else firstRowByHash.set(hash, row.rowNumber);
    }

    return matched;
  });
}

export interface AppExportMatchSummary {
  /** 取り込みを送る行(口座が合った行)。ファイル内の重複も含む */
  importable: MatchedAppExportRow[];
  accountUnmatched: MatchedAppExportRow[];
  categoryUnmatched: MatchedAppExportRow[];
  duplicateInFile: MatchedAppExportRow[];
}

export function summarizeAppExportMatches(
  matched: MatchedAppExportRow[],
): AppExportMatchSummary {
  return {
    importable: matched.filter((m) => m.accountId != null),
    accountUnmatched: matched.filter((m) => m.accountId == null),
    categoryUnmatched: matched.filter((m) => m.accountId != null && m.categoryProblem),
    duplicateInFile: matched.filter((m) => m.duplicateOfRowNumber != null),
  };
}

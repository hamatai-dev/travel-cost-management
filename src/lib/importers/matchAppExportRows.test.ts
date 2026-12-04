import { describe, expect, it } from "vitest";
import { buildAppExportImportRows } from "@/lib/transactions/buildAppExportImportRows";
import { computeDedupeHash } from "@/lib/transactions/dedupeHash";
import type { AppExportRow } from "./appExport";
import { matchAppExportRows, summarizeAppExportMatches } from "./matchAppExportRows";

const ACCOUNTS = [
  { id: "acc-cash", name: "現金" },
  { id: "acc-wise", name: "Wise" },
];

const CATEGORIES = [
  { id: "cat-eatout", name: "外食", kind: "expense" as const, user_id: null },
  { id: "cat-other-income", name: "その他収入", kind: "income" as const, user_id: null },
  { id: "cat-gift", name: "お祝い", kind: "both" as const, user_id: "user-1" },
];

function row(overrides: Partial<AppExportRow> = {}): AppExportRow {
  return {
    rowNumber: 2,
    date: "2026-11-03",
    transactionType: "expense",
    merchant: "タコス屋",
    amountOriginal: 120,
    currencyOriginal: "MXN",
    category: "外食",
    accountName: "現金",
    ...overrides,
  };
}

describe("matchAppExportRows(口座・カテゴリを既存のものと突き合わせる)", () => {
  it("Given 口座もカテゴリも既存の名前と同じ行, When 突き合わせる, Then 口座IDとカテゴリIDが決まり、既存と同じ式のハッシュを持つ", () => {
    // Given
    const rows = [row()];

    // When
    const [m] = matchAppExportRows(rows, ACCOUNTS, CATEGORIES);

    // Then
    expect(m.accountId).toBe("acc-cash");
    expect(m.categoryId).toBe("cat-eatout");
    expect(m.accountProblem).toBeUndefined();
    expect(m.categoryProblem).toBeUndefined();
    expect(m.dedupeHash).toBe(computeDedupeHash("acc-cash", "2026-11-03", 120, "タコス屋"));
  });

  it("Given 存在しない口座名「財布」の行, When 突き合わせる, Then 口座を作らず、取り込まない行として理由を持たせる", () => {
    // Given
    const rows = [row({ accountName: "財布" })];

    // When
    const matched = matchAppExportRows(rows, ACCOUNTS, CATEGORIES);
    const summary = summarizeAppExportMatches(matched);

    // Then
    expect(matched[0].accountId).toBeNull();
    expect(matched[0].accountProblem).toBe("口座「財布」が見つかりません");
    expect(summary.accountUnmatched).toHaveLength(1);
    expect(summary.importable).toHaveLength(0);
    expect(buildAppExportImportRows(matched).size).toBe(0);
  });

  it("Given 同じ名前の口座が2つある(種別違い), When 突き合わせる, Then どちらか決めずに取り込まない行にする", () => {
    // Given
    const accounts = [...ACCOUNTS, { id: "acc-cash-2", name: "現金" }];

    // When
    const [m] = matchAppExportRows([row()], accounts, CATEGORIES);

    // Then
    expect(m.accountId).toBeNull();
    expect(m.accountProblem).toContain("複数");
  });

  it("Given 存在しないカテゴリ名「おやつ」の行, When 突き合わせる, Then カテゴリを作らず、未分類(null)で取り込む行として理由を持たせる", () => {
    // Given
    const rows = [row({ category: "おやつ" })];

    // When
    const matched = matchAppExportRows(rows, ACCOUNTS, CATEGORIES);
    const summary = summarizeAppExportMatches(matched);

    // Then
    expect(matched[0].accountId).toBe("acc-cash");
    expect(matched[0].categoryId).toBeNull();
    expect(matched[0].categoryProblem).toBe("カテゴリ「おやつ」が見つかりません");
    expect(summary.categoryUnmatched).toHaveLength(1);
    expect(summary.importable).toHaveLength(1);
  });

  it("Given 収入の行に支出専用のカテゴリ「外食」, When 突き合わせる, Then 合わないカテゴリとして未分類で取り込む", () => {
    // Given
    const rows = [row({ transactionType: "income", category: "外食" })];

    // When
    const [m] = matchAppExportRows(rows, ACCOUNTS, CATEGORIES);

    // Then
    expect(m.categoryId).toBeNull();
    expect(m.categoryProblem).toBe("カテゴリ「外食」は収入には使えません");
  });

  it("Given 収入の行に収入用・両用のカテゴリ, When 突き合わせる, Then そのカテゴリIDに決まる", () => {
    // Given
    const rows = [
      row({ rowNumber: 2, transactionType: "income", category: "その他収入" }),
      row({ rowNumber: 3, transactionType: "income", category: "お祝い", merchant: "祖母" }),
    ];

    // When
    const matched = matchAppExportRows(rows, ACCOUNTS, CATEGORIES);

    // Then
    expect(matched.map((m) => m.categoryId)).toEqual(["cat-other-income", "cat-gift"]);
  });

  it("Given 共通のカテゴリと自分で作ったカテゴリが同じ名前, When 突き合わせる, Then 自分で作ったほうを使う", () => {
    // Given
    const categories = [
      ...CATEGORIES,
      { id: "cat-eatout-mine", name: "外食", kind: "expense" as const, user_id: "user-1" },
    ];

    // When
    const [m] = matchAppExportRows([row()], ACCOUNTS, categories);

    // Then
    expect(m.categoryId).toBe("cat-eatout-mine");
  });

  it("Given カテゴリが空(未分類)の行, When 突き合わせる, Then 問題なしの未分類として扱う", () => {
    // Given
    const rows = [row({ category: undefined })];

    // When
    const [m] = matchAppExportRows(rows, ACCOUNTS, CATEGORIES);

    // Then
    expect(m.categoryId).toBeNull();
    expect(m.categoryProblem).toBeUndefined();
  });

  it("Given 同じ日・同じ店・同じ金額の現金の支払いが2行, When 突き合わせる, Then 2行目は1行目と同じハッシュになり、ファイル内の重複として印が付く(メモが違っても同じ)", () => {
    // Given
    const rows = [
      row({ rowNumber: 2, memo: "1回目" }),
      row({ rowNumber: 5, memo: "2回目" }),
    ];

    // When
    const matched = matchAppExportRows(rows, ACCOUNTS, CATEGORIES);
    const summary = summarizeAppExportMatches(matched);

    // Then
    expect(matched[1].dedupeHash).toBe(matched[0].dedupeHash);
    expect(matched[0].duplicateOfRowNumber).toBeUndefined();
    expect(matched[1].duplicateOfRowNumber).toBe(2);
    expect(summary.duplicateInFile.map((m) => m.row.rowNumber)).toEqual([5]);
  });

  it("Given 同じ日・同じ金額で支払い先を「(2回目)」に変えた2行, When 突き合わせる, Then 別の取引として重複の印は付かない", () => {
    // Given
    const rows = [
      row({ rowNumber: 2 }),
      row({ rowNumber: 3, merchant: "タコス屋(2回目)" }),
    ];

    // When
    const matched = matchAppExportRows(rows, ACCOUNTS, CATEGORIES);

    // Then
    expect(summarizeAppExportMatches(matched).duplicateInFile).toHaveLength(0);
  });

  it("Given 同じ日・同じ店・同じ金額でも口座が違う2行, When 突き合わせる, Then 重複とはみなさない", () => {
    // Given
    const rows = [row({ rowNumber: 2 }), row({ rowNumber: 3, accountName: "Wise" })];

    // When
    const matched = matchAppExportRows(rows, ACCOUNTS, CATEGORIES);

    // Then
    expect(summarizeAppExportMatches(matched).duplicateInFile).toHaveLength(0);
  });
});

describe("buildAppExportImportRows(口座ごとの取込行にする)", () => {
  it("Given 現金とWiseの行・収入の行・カテゴリが合わない行・口座が合わない行, When 取込行にする, Then 口座ごとに分かれ、種別とカテゴリIDを持ち、口座が合わない行は入らない", () => {
    // Given
    const matched = matchAppExportRows(
      [
        row({ rowNumber: 2 }),
        row({ rowNumber: 3, transactionType: "income", category: "その他収入", merchant: "返金", amountJpy: 2400 }),
        row({ rowNumber: 4, accountName: "Wise", category: "おやつ" }),
        row({ rowNumber: 5, accountName: "財布" }),
      ],
      ACCOUNTS,
      CATEGORIES,
    );

    // When
    const groups = buildAppExportImportRows(matched);

    // Then
    expect([...groups.keys()]).toEqual(["acc-cash", "acc-wise"]);
    const cash = groups.get("acc-cash")!;
    expect(cash.map((r) => [r.transactionType, r.categoryId, r.amountJpy])).toEqual([
      ["expense", "cat-eatout", undefined],
      ["income", "cat-other-income", 2400],
    ]);
    expect(groups.get("acc-wise")!.map((r) => r.categoryId)).toEqual([null]);
    expect(cash.every((r) => r.source === "csv_import")).toBe(true);
  });
});

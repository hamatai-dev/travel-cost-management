import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildTransactionsCsv,
  type ExportableTransaction,
} from "@/lib/transactions/buildTransactionsCsv";
import { detectAppExportCsv, parseAppExportCsv } from "./appExport";
import { parseCsvText } from "./index";

const HEADER =
  '"日付","種別","支払い先","金額","通貨","円換算","カテゴリ","支払い種別","国","メモ","取込元"';

function csv(...rows: string[]): string {
  return [HEADER, ...rows].join("\r\n");
}

describe("アプリの書き出し形式CSVアダプター(parseAppExportCsv)", () => {
  it("Given 現地通貨で円換算が入った支出の行, When parse する, Then 支出として口座名・カテゴリ・国・メモを引き継ぐ", () => {
    // Given
    const text = csv(
      '"2026-11-03","支出","タコス屋 ラ・エスキーナ","120","MXN","960","外食","現金","メキシコ","昼ごはん",""',
    );

    // When
    const result = parseAppExportCsv(text);

    // Then
    expect(result.invalidRows).toEqual([]);
    expect(result.rows).toEqual([
      {
        rowNumber: 2,
        date: "2026-11-03",
        transactionType: "expense",
        merchant: "タコス屋 ラ・エスキーナ",
        amountOriginal: 120,
        currencyOriginal: "MXN",
        amountJpy: 960,
        category: "外食",
        accountName: "現金",
        country: "メキシコ",
        memo: "昼ごはん",
      },
    ]);
  });

  it("Given 種別が「収入」の行, When parse する, Then 収入(income)として読む", () => {
    // Given
    const text = csv(
      '"2026-11-06","収入","友人から立替の返金","300","MXN","2400","その他収入","現金","メキシコ","",""',
    );

    // When
    const [row] = parseAppExportCsv(text).rows;

    // Then
    expect(row.transactionType).toBe("income");
    expect(row.category).toBe("その他収入");
  });

  it("Given 円換算が空の現地通貨の行, When parse する, Then 円換算を未確定(undefined)にする(現金の入力と同じく後でレートを引く)", () => {
    // Given
    const text = csv('"2026-11-03","支出","メトロ","15","MXN","","交通","現金","メキシコ","",""');

    // When
    const [row] = parseAppExportCsv(text).rows;

    // Then
    expect(row.amountJpy).toBeUndefined();
    expect(row.amountOriginal).toBe(15);
    expect(row.currencyOriginal).toBe("MXN");
  });

  it("Given 空行と「,,,」だけの行が混ざったCSV, When parse する, Then それらを飛ばし、行番号は表計算ソフトの行に合わせたままにする", () => {
    // Given
    const text = csv(
      "",
      ",,,,,,,,,,",
      '"2026-11-03","支出","メトロ","15","MXN","","交通","現金","","",""',
      "",
    );

    // When
    const result = parseAppExportCsv(text);

    // Then
    expect(result.invalidRows).toEqual([]);
    expect(result.rows.map((r) => r.rowNumber)).toEqual([4]);
  });

  it("Given 支払い先が空の収入の行, When parse する, Then 現金の入力画面と同じく支払い先を「収入」にする", () => {
    // Given
    const text = csv('"2026-11-07","収入","","5000","JPY","","","現金","","",""');

    // When
    const [row] = parseAppExportCsv(text).rows;

    // Then
    expect(row.merchant).toBe("収入");
    expect(row.category).toBeUndefined();
  });

  it("Given カテゴリが「未分類」の行, When parse する, Then カテゴリなしとして読む(書き出し時の未分類を戻す)", () => {
    // Given
    const text = csv('"2026-11-03","支出","露店","50","MXN","","未分類","現金","","",""');

    // When
    const [row] = parseAppExportCsv(text).rows;

    // Then
    expect(row.category).toBeUndefined();
  });

  it("Given 手で書いた「2026/11/3」の日付と「1,200」の金額, When parse する, Then YYYY-MM-DD と数値にそろえる", () => {
    // Given
    const text = csv('2026/11/3,支出,本屋,"1,200",jpy,,日用品,現金,,,');

    // When
    const [row] = parseAppExportCsv(text).rows;

    // Then
    expect(row.date).toBe("2026-11-03");
    expect(row.amountOriginal).toBe(1200);
    expect(row.currencyOriginal).toBe("JPY");
  });

  it("Given 日付・種別・金額・通貨・円換算・口座が読めない行, When parse する, Then 黙って捨てずに行番号と理由を返す", () => {
    // Given
    const text = csv(
      '"2026-13-01","支出","A","10","MXN","","","現金","","",""',
      '"2026-11-03","返金","B","10","MXN","","","現金","","",""',
      '"2026-11-03","支出","C","0","MXN","","","現金","","",""',
      '"2026-11-03","支出","D","10","ペソ","","","現金","","",""',
      '"2026-11-03","支出","E","10","MXN","約80円","","現金","","",""',
      '"2026-11-03","支出","F","10","MXN","","","","","",""',
    );

    // When
    const result = parseAppExportCsv(text);

    // Then
    expect(result.rows).toEqual([]);
    expect(result.invalidRows.map((r) => r.rowNumber)).toEqual([2, 3, 4, 5, 6, 7]);
    expect(result.invalidRows[0].reason).toContain("日付");
    expect(result.invalidRows[1].reason).toContain("種別");
    expect(result.invalidRows[2].reason).toContain("金額");
    expect(result.invalidRows[3].reason).toContain("通貨");
    expect(result.invalidRows[4].reason).toContain("円換算");
    expect(result.invalidRows[5].reason).toContain("支払い種別");
  });

  it("Given buildTransactionsCsv で書き出したCSV(店名にカンマ・引用符・改行を含む), When 読み戻す, Then 同じ内容になる", () => {
    // Given
    const exported: ExportableTransaction[] = [
      {
        date: "2026-11-03",
        merchant: 'Café "El Sol", Centro',
        amountOriginal: 85.5,
        currencyOriginal: "MXN",
        amountJpy: null,
        categoryName: "外食",
        accountName: "現金",
        country: "メキシコ",
        memo: "1行目\n2行目",
        source: "cash",
        transactionType: "expense",
      },
      {
        date: "2026-11-04",
        merchant: "仕事の報酬",
        amountOriginal: 30000,
        currencyOriginal: "JPY",
        amountJpy: 30000,
        categoryName: "事業収入",
        accountName: "現金",
        country: null,
        memo: null,
        source: "cash",
        transactionType: "income",
      },
    ];
    const text = buildTransactionsCsv(exported);

    // When
    const result = parseAppExportCsv(text);

    // Then
    expect(result.invalidRows).toEqual([]);
    expect(result.rows).toEqual([
      {
        rowNumber: 2,
        date: "2026-11-03",
        transactionType: "expense",
        merchant: 'Café "El Sol", Centro',
        amountOriginal: 85.5,
        currencyOriginal: "MXN",
        amountJpy: undefined,
        category: "外食",
        accountName: "現金",
        country: "メキシコ",
        memo: "1行目\n2行目",
      },
      {
        rowNumber: 3,
        date: "2026-11-04",
        transactionType: "income",
        merchant: "仕事の報酬",
        amountOriginal: 30000,
        currencyOriginal: "JPY",
        amountJpy: 30000,
        category: "事業収入",
        accountName: "現金",
        country: undefined,
        memo: undefined,
      },
    ]);
  });

  it("Given 見本のCSV(fixtures/app-export-sample.csv), When parse する, Then 支出4件・収入2件がすべて読め、円換算が空の行は未確定になる", () => {
    // Given
    const text = readFileSync(
      path.join(__dirname, "fixtures", "app-export-sample.csv"),
      "utf-8",
    );

    // When
    const result = parseAppExportCsv(text);

    // Then
    expect(result.invalidRows).toEqual([]);
    expect(result.rows.filter((r) => r.transactionType === "expense")).toHaveLength(4);
    expect(result.rows.filter((r) => r.transactionType === "income")).toHaveLength(2);
    expect(result.rows.filter((r) => r.amountJpy === undefined)).toHaveLength(4);
  });
});

describe("アプリの書き出し形式の判定(detectAppExportCsv / parseCsvText)", () => {
  it("Given BOM付きで見出しが書き出し形式と一致するCSV, When 判定する, Then 認識する", () => {
    // Given
    const text = "﻿" + csv('"2026-11-03","支出","A","10","MXN","","","現金","","",""');

    // When / Then
    expect(detectAppExportCsv(text)).toBe(true);
    expect(parseAppExportCsv(text).rows).toHaveLength(1);
  });

  it("Given 引用符なしで書いた見出し, When 判定する, Then 認識する", () => {
    // Given
    const text = "日付,種別,支払い先,金額,通貨,円換算,カテゴリ,支払い種別,国,メモ,取込元\n";

    // When / Then
    expect(detectAppExportCsv(text)).toBe(true);
  });

  it("Given 列が1つ足りない見出し, When 判定する, Then 認識しない", () => {
    // Given
    const text = "日付,種別,支払い先,金額,通貨,円換算,カテゴリ,支払い種別,国,メモ\n";

    // When / Then
    expect(detectAppExportCsv(text)).toBe(false);
  });

  it("Given 支払い種別に「三井住友カード」「エポスカード」を含む書き出しCSV, When parseCsvText で形式を判定する, Then カード会社ではなくアプリの書き出し形式として読む", () => {
    // Given
    const text = csv(
      '"2026-11-03","支出","本屋","1200","JPY","1200","日用品","三井住友カード","日本","","csv_import"',
      '"2026-11-04","支出","服屋","3000","JPY","3000","日用品","エポスカード","日本","","csv_import"',
    );

    // When
    const result = parseCsvText(text);

    // Then
    expect(result.kind).toBe("app");
  });

  it.each([
    ["三井住友カード", "ご利用者,カード名称\n山田様,三井住友カード\n2026/11/01,テスト店,1000,1,1,1000,\n"],
    ["エポスカード", "エポスカード ご利用明細\n"],
    ["楽天カード", "利用日,利用店名・商品名,利用者\n"],
    [
      "Wise",
      "ID,ステータス,送金の種類,作成日,完了日,送金手数料,送金手数料の通貨,受取手数料,受取手数料の通貨,送金元通貨,送金額,送金元通貨,送金先,受取額,受取通貨\n",
    ],
  ])("Given %s のCSVの先頭, When 判定する, Then アプリの書き出し形式とは認識しない", (_, text) => {
    // When / Then
    expect(detectAppExportCsv(text)).toBe(false);
  });

  it("Given E2E用の楽天カードの見本CSV, When parseCsvText で形式を判定する, Then これまでどおり楽天カードとして読む", () => {
    // Given
    const text = readFileSync(
      path.join(__dirname, "../../../e2e/fixtures/rakuten-sample.csv"),
      "utf-8",
    );

    // When
    const result = parseCsvText(text);

    // Then
    expect(result.kind).toBe("card");
    if (result.kind === "card") expect(result.adapter.id).toBe("rakuten");
  });
});

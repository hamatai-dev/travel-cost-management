import Papa from "papaparse";
import { TRANSACTIONS_CSV_HEADER } from "@/lib/transactions/buildTransactionsCsv";
import type { NormalizedTransaction, TransactionType } from "@/types/transaction";

// このアプリが書き出すCSV(buildTransactionsCsv)と同じ形を取り込む。
// 0:日付 1:種別 2:支払い先 3:金額 4:通貨 5:円換算 6:カテゴリ 7:支払い種別 8:国 9:メモ 10:取込元
//
// カード会社のCSVと違い、1ファイルの中に複数の口座(支払い種別)・支出と収入が混ざる。
// 口座・カテゴリの名前が既存のものに合うかどうかは、ここでは判定しない
// (matchAppExportRows で、ログイン中のユーザーの口座・カテゴリと突き合わせる)。

export interface AppExportRow extends NormalizedTransaction {
  /** 表計算ソフトで開いたときの行番号(見出しが1行目) */
  rowNumber: number;
  transactionType: TransactionType;
  accountName: string;
}

export interface InvalidAppExportRow {
  rowNumber: number;
  reason: string;
}

export interface AppExportParseResult {
  rows: AppExportRow[];
  invalidRows: InvalidAppExportRow[];
}

const TYPE_FROM_LABEL: Record<string, TransactionType> = {
  支出: "expense",
  収入: "income",
};

// 書き出し時、カテゴリ未設定の取引は「未分類」として出力される。
const UNCATEGORIZED_LABEL = "未分類";

const DEFAULT_MERCHANT: Record<TransactionType, string> = {
  expense: "現金支払い",
  income: "収入",
};

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * 1行目(見出し)が書き出し形式の見出しとぴったり一致するときだけ true。
 * カード会社の判定は「ファイル内のどこかに社名がある」程度なので、
 * 支払い種別に「三井住友カード」などを含むこの形式はこちらを先に判定する必要がある。
 */
export function detectAppExportCsv(text: string): boolean {
  const firstLine = stripBom(text).split(/\r?\n/, 1)[0] ?? "";
  const header = Papa.parse<string[]>(firstLine).data[0];
  if (!header || header.length !== TRANSACTIONS_CSV_HEADER.length) return false;
  return TRANSACTIONS_CSV_HEADER.every((name, i) => header[i]?.trim() === name);
}

/** YYYY-MM-DD または YYYY/M/D を YYYY-MM-DD にそろえる。実在しない日付は null。 */
function normalizeDate(value: string): string | null {
  const m = value.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (!m) return null;
  const [, y, mo, d] = m;
  const iso = `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso) {
    return null;
  }
  return iso;
}

/** 「1,200」のような桁区切りも許す。数でなければ null。 */
function parseNumber(value: string): number | null {
  const cleaned = value.replace(/,/g, "").trim();
  if (cleaned === "") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

type RowParse = { ok: true; row: AppExportRow } | { ok: false; reason: string };

function parseRow(cells: string[], rowNumber: number): RowParse {
  const [
    rawDate = "",
    rawType = "",
    rawMerchant = "",
    rawAmount = "",
    rawCurrency = "",
    rawAmountJpy = "",
    rawCategory = "",
    rawAccount = "",
    rawCountry = "",
    rawMemo = "",
  ] = cells.map((c) => c.trim());

  const date = normalizeDate(rawDate);
  if (!date) return { ok: false, reason: `日付「${rawDate}」が読めません(例: 2026-12-01)` };

  const transactionType = TYPE_FROM_LABEL[rawType];
  if (!transactionType) {
    return { ok: false, reason: `種別「${rawType}」は「支出」か「収入」にしてください` };
  }

  const amountOriginal = parseNumber(rawAmount);
  if (amountOriginal == null || amountOriginal <= 0) {
    return { ok: false, reason: `金額「${rawAmount}」は0より大きい数にしてください` };
  }

  const currencyOriginal = rawCurrency.toUpperCase();
  if (!/^[A-Z]{3}$/.test(currencyOriginal)) {
    return { ok: false, reason: `通貨「${rawCurrency}」は JPY のような3文字にしてください` };
  }

  let amountJpy: number | undefined;
  if (rawAmountJpy !== "") {
    const n = parseNumber(rawAmountJpy);
    if (n == null || n < 0) {
      return { ok: false, reason: `円換算「${rawAmountJpy}」が数ではありません(空欄なら後でレートを引きます)` };
    }
    amountJpy = n;
  }

  if (rawAccount === "") return { ok: false, reason: "支払い種別(口座の名前)が空です" };

  return {
    ok: true,
    row: {
      rowNumber,
      date,
      transactionType,
      // 支払い先が空のときは、現金の入力画面と同じ既定の名前にする
      merchant: rawMerchant || DEFAULT_MERCHANT[transactionType],
      amountOriginal,
      currencyOriginal,
      amountJpy,
      category:
        rawCategory === "" || rawCategory === UNCATEGORIZED_LABEL ? undefined : rawCategory,
      accountName: rawAccount,
      country: rawCountry || undefined,
      memo: rawMemo || undefined,
    },
  };
}

export function parseAppExportCsv(text: string): AppExportParseResult {
  const records = Papa.parse<string[]>(stripBom(text)).data;
  const rows: AppExportRow[] = [];
  const invalidRows: InvalidAppExportRow[] = [];

  // records[0] は見出し。表計算ソフトの行番号に合わせて、データは2行目から数える。
  records.slice(1).forEach((cells, i) => {
    const rowNumber = i + 2;
    // 空行や、表計算ソフトが残しがちな「,,,,,」だけの行は飛ばす
    if (cells.every((c) => c.trim() === "")) return;

    const result = parseRow(cells, rowNumber);
    if (result.ok) rows.push(result.row);
    else invalidRows.push({ rowNumber, reason: result.reason });
  });

  return { rows, invalidRows };
}

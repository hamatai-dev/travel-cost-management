"use client";

import { useState, type ChangeEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { AppExportPreview } from "@/components/import/app-export-preview";
import { fetchAccounts } from "@/lib/accounts/supabaseAccountManagement";
import { fetchCategoriesForMatching } from "@/lib/categories/supabaseCategories";
import {
  parseCsvFile,
  UnrecognizedCsvFormatError,
  type ParseCsvResult,
} from "@/lib/importers";
import type { InvalidAppExportRow } from "@/lib/importers/appExport";
import {
  matchAppExportRows,
  type MatchedAppExportRow,
} from "@/lib/importers/matchAppExportRows";
import { createClient } from "@/lib/supabase/client";
import type { ImportOutcome } from "@/lib/transactions/csvImport";
import { runAppExportImport, runCsvImport } from "@/lib/transactions/runCsvImport";

// カード会社/Wiseの明細と、このアプリの書き出し形式(口座・カテゴリを既存のものと突き合わせ済み)
type Preview =
  | { kind: "card"; parsed: Extract<ParseCsvResult, { kind: "card" }> }
  | { kind: "app"; matched: MatchedAppExportRow[]; invalidRows: InvalidAppExportRow[] };

type State =
  | { step: "idle" }
  | { step: "previewing"; fileName: string; preview: Preview }
  | { step: "importing"; fileName: string; preview: Preview }
  | { step: "done"; outcome: ImportOutcome };

async function getUserId(supabase: ReturnType<typeof createClient>): Promise<string> {
  const { data } = await supabase.auth.getUser();
  const userId = data.user?.id;
  if (!userId) throw new Error("ログイン情報が確認できませんでした。");
  return userId;
}

async function buildPreview(parsed: ParseCsvResult): Promise<Preview> {
  if (parsed.kind === "card") return { kind: "card", parsed };

  const supabase = createClient();
  const userId = await getUserId(supabase);
  const [accounts, categories] = await Promise.all([
    fetchAccounts(supabase, userId),
    fetchCategoriesForMatching(supabase, userId),
  ]);
  return {
    kind: "app",
    matched: matchAppExportRows(parsed.parsed.rows, accounts, categories),
    invalidRows: parsed.parsed.invalidRows,
  };
}

const PREVIEW_ROW_COUNT = 10;

export default function ImportPage() {
  const [state, setState] = useState<State>({ step: "idle" });

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // 同じファイルを連続で選び直せるようにする
    if (!file) return;

    let parsed: ParseCsvResult;
    try {
      parsed = await parseCsvFile(file);
    } catch (err) {
      toast.error(
        err instanceof UnrecognizedCsvFormatError
          ? err.message
          : "CSVの読み込みに失敗しました。ファイルを確認してください。",
      );
      return;
    }

    try {
      const preview = await buildPreview(parsed);
      setState({ step: "previewing", fileName: file.name, preview });
    } catch (err) {
      // 口座・カテゴリの取得(突き合わせ用)に失敗したとき
      toast.error(err instanceof Error ? err.message : "口座・カテゴリの取得に失敗しました。");
    }
  }

  async function handleImport() {
    if (state.step !== "previewing") return;
    const { fileName, preview } = state;
    setState({ step: "importing", fileName, preview });

    try {
      const supabase = createClient();
      const userId = await getUserId(supabase);

      const outcome =
        preview.kind === "card"
          ? await runCsvImport(supabase, userId, preview.parsed, fileName)
          : await runAppExportImport(supabase, userId, preview.matched, fileName);
      setState({ step: "done", outcome });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "インポートに失敗しました。");
      setState({ step: "previewing", fileName, preview });
    }
  }

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 p-4 [&>*]:min-w-0">
      <div>
        <h1 className="text-xl font-semibold">CSVインポート</h1>
        <p className="text-sm text-muted-foreground">
          三井住友カード・エポスカード・楽天カード・Wiseの明細CSVと、このアプリで書き出したCSV(現金の支払い・収入をまとめて入れるとき)に対応しています。
        </p>
      </div>

      <div>
        <label
          htmlFor="csvFile"
          className="block cursor-pointer rounded-md border border-dashed px-4 py-8 text-center text-sm text-muted-foreground hover:bg-accent/50"
        >
          CSVファイルを選択
        </label>
        <input
          id="csvFile"
          type="file"
          accept=".csv,text/csv"
          onChange={handleFileChange}
          className="hidden"
        />
      </div>

      {(state.step === "previewing" || state.step === "importing") &&
        state.preview.kind === "app" && (
          <AppExportPreview
            fileName={state.fileName}
            matched={state.preview.matched}
            invalidRows={state.preview.invalidRows}
            importing={state.step === "importing"}
            onImport={handleImport}
          />
        )}

      {(state.step === "previewing" || state.step === "importing") &&
        state.preview.kind === "card" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {state.preview.parsed.adapter.label}の明細として認識しました(
              {state.preview.parsed.transactions.length}件、ファイル: {state.fileName})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>日付</TableHead>
                    <TableHead>支払い先</TableHead>
                    <TableHead>金額</TableHead>
                    <TableHead>カテゴリ</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {state.preview.parsed.transactions
                    .slice(0, PREVIEW_ROW_COUNT)
                    .map((t, i) => (
                      <TableRow key={i}>
                        <TableCell>{t.date}</TableCell>
                        <TableCell className="max-w-[200px] truncate">
                          {t.merchant}
                        </TableCell>
                        <TableCell>
                          {t.amountOriginal.toLocaleString()} {t.currencyOriginal}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {t.category ?? "-"}
                        </TableCell>
                      </TableRow>
                    ))}
                </TableBody>
              </Table>
            </div>
            {state.preview.parsed.transactions.length > PREVIEW_ROW_COUNT && (
              <p className="text-xs text-muted-foreground">
                他 {state.preview.parsed.transactions.length - PREVIEW_ROW_COUNT} 件は省略して表示しています
              </p>
            )}

            <Button
              onClick={handleImport}
              disabled={state.step === "importing"}
              className="w-full"
            >
              {state.step === "importing" ? "インポート中..." : "インポートする"}
            </Button>
          </CardContent>
        </Card>
      )}

      {state.step === "done" && (
        <p className="text-sm text-green-600">
          {state.outcome.insertedCount}件取り込みました。
          {state.outcome.duplicateCount > 0 &&
            `(${state.outcome.duplicateCount}件は既存データと重複のためスキップ)`}
        </p>
      )}
    </main>
  );
}

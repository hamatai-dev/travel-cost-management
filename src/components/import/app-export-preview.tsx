"use client";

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
import type { InvalidAppExportRow } from "@/lib/importers/appExport";
import {
  summarizeAppExportMatches,
  type MatchedAppExportRow,
} from "@/lib/importers/matchAppExportRows";

const PREVIEW_ROW_COUNT = 10;

interface Props {
  fileName: string;
  matched: MatchedAppExportRow[];
  invalidRows: InvalidAppExportRow[];
  importing: boolean;
  onImport: () => void;
}

interface Problem {
  rowNumber: number;
  message: string;
  outcome: string;
}

function collectProblems(
  matched: MatchedAppExportRow[],
  invalidRows: InvalidAppExportRow[],
): Problem[] {
  const problems: Problem[] = invalidRows.map((r) => ({
    rowNumber: r.rowNumber,
    message: r.reason,
    outcome: "取り込みません",
  }));
  for (const m of matched) {
    if (m.accountProblem) {
      problems.push({
        rowNumber: m.row.rowNumber,
        message: m.accountProblem,
        outcome: "取り込みません",
      });
    } else if (m.categoryProblem) {
      problems.push({
        rowNumber: m.row.rowNumber,
        message: m.categoryProblem,
        outcome: "未分類で取り込みます",
      });
    }
  }
  return problems.sort((a, b) => a.rowNumber - b.rowNumber);
}

export function AppExportPreview({
  fileName,
  matched,
  invalidRows,
  importing,
  onImport,
}: Props) {
  const summary = summarizeAppExportMatches(matched);
  const problems = collectProblems(matched, invalidRows);
  const importable = summary.importable;
  // ファイル内の重複行は送っても DB 側でスキップされるので、入る見込みの件数・一覧から除く
  const willInsert = importable.filter((m) => m.duplicateOfRowNumber == null);
  const expenseCount = willInsert.filter((m) => m.row.transactionType === "expense").length;
  const incomeCount = willInsert.length - expenseCount;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          このアプリの書き出し形式として認識しました(
          {matched.length + invalidRows.length}行、ファイル: {fileName})
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul className="space-y-1 text-sm">
          <li>
            取り込む: <span className="font-semibold">{willInsert.length}件</span>
            <span className="text-muted-foreground">
              (支出 {expenseCount}件・収入 {incomeCount}件)
            </span>
          </li>
          {summary.categoryUnmatched.length > 0 && (
            <li>
              カテゴリが合わず、未分類で取り込む: {summary.categoryUnmatched.length}件
            </li>
          )}
          {summary.duplicateInFile.length > 0 && (
            <li>ファイル内で重複し、入らない: {summary.duplicateInFile.length}件</li>
          )}
          {summary.accountUnmatched.length > 0 && (
            <li>口座が合わず、取り込まない: {summary.accountUnmatched.length}件</li>
          )}
          {invalidRows.length > 0 && (
            <li>読めず、取り込まない: {invalidRows.length}件</li>
          )}
        </ul>

        {problems.length > 0 && (
          <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/40">
            <p className="font-medium">確認が必要な行</p>
            <ul className="space-y-1">
              {problems.map((p) => (
                <li key={`${p.rowNumber}-${p.message}`}>
                  {p.rowNumber}行目: {p.message}
                  <span className="text-muted-foreground"> → {p.outcome}</span>
                </li>
              ))}
            </ul>
            {summary.accountUnmatched.length > 0 && (
              <p className="text-xs text-muted-foreground">
                口座は新しく作りません。設定の口座と同じ名前に直すと取り込めます。
              </p>
            )}
          </div>
        )}

        {summary.duplicateInFile.length > 0 && (
          <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/40">
            <p className="font-medium">同じ取引とみなされる行があります</p>
            <ul className="space-y-1">
              {summary.duplicateInFile.map((m) => (
                <li key={m.row.rowNumber}>
                  {m.row.rowNumber}行目は{m.duplicateOfRowNumber}
                  行目と、日付・支払い先・金額・口座が同じため、入りません
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              別の支払いとして入れたいときは、支払い先を「〇〇(2回目)」のように変えてください。メモの違いでは区別されません。
            </p>
          </div>
        )}

        <p className="rounded-md border p-3 text-xs text-muted-foreground">
          このアプリで入力した取引を書き出したCSVを、そのまま取り込み直すと二重に登録されます(入力した取引と取り込んだ取引は、同じものと判定されません)。まだ入っていない分だけのCSVにしてください。
        </p>

        {willInsert.length > 0 && (
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>日付</TableHead>
                  <TableHead>種別</TableHead>
                  <TableHead>支払い先</TableHead>
                  <TableHead>金額</TableHead>
                  <TableHead>口座</TableHead>
                  <TableHead>カテゴリ</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {willInsert.slice(0, PREVIEW_ROW_COUNT).map(({ row, categoryProblem }) => (
                  <TableRow key={row.rowNumber}>
                    <TableCell>{row.date}</TableCell>
                    <TableCell>
                      {row.transactionType === "income" ? "収入" : "支出"}
                    </TableCell>
                    <TableCell className="max-w-[200px] truncate">{row.merchant}</TableCell>
                    <TableCell>
                      {row.amountOriginal.toLocaleString()} {row.currencyOriginal}
                    </TableCell>
                    <TableCell>{row.accountName}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {categoryProblem ? "未分類" : (row.category ?? "未分類")}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {willInsert.length > PREVIEW_ROW_COUNT && (
          <p className="text-xs text-muted-foreground">
            他 {willInsert.length - PREVIEW_ROW_COUNT} 件は省略して表示しています
          </p>
        )}

        <Button
          onClick={onImport}
          disabled={importing || willInsert.length === 0}
          className="w-full"
        >
          {importing
            ? "インポート中..."
            : willInsert.length === 0
              ? "取り込める行がありません"
              : `${willInsert.length}件をインポートする`}
        </Button>
      </CardContent>
    </Card>
  );
}

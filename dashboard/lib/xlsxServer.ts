// Server side of lib/xlsx.ts: a workbook as a download response.
import writeXlsxFile from 'write-excel-file/node';
import { toWorkbook, type SheetSpec } from './xlsx.ts';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const write = writeXlsxFile as unknown as (s: unknown, o: unknown) => { toBuffer(): Promise<Buffer> };

export async function xlsxResponse(specs: SheetSpec[], name: string): Promise<Response> {
  const { sheets, options } = toWorkbook(specs);
  const buf = await write(sheets, options).toBuffer();
  return new Response(new Uint8Array(buf), { headers: {
    'Content-Type': XLSX, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' } });
}

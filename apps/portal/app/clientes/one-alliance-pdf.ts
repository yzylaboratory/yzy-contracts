import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { oneAllianceErrors, oneAllianceFieldVisible, oneAllianceSections, type OneAllianceValues } from "./one-alliance-fields";

export const oneAllianceTemplateUrl = "/formularios/one-alliance-persona-fisica.pdf";
const ink = rgb(0.04, 0.13, 0.32);

export class OneAllianceFieldError extends Error {
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.field = field;
  }
}

export async function fillOneAlliancePdf(template: ArrayBuffer | Uint8Array, values: OneAllianceValues) {
  const [invalid] = Object.entries(oneAllianceErrors(values));
  if (invalid) throw new OneAllianceFieldError(...invalid);
  const document = await PDFDocument.load(template);
  const page = document.getPage(0);
  const font = await document.embedFont(StandardFonts.Helvetica);
  const height = page.getHeight();
  for (const { fields } of oneAllianceSections) {
    for (const field of fields) {
      if (!oneAllianceFieldVisible(field, values)) continue;
      const value = values[field.id].trim().normalize("NFC").replace(/\s+/g, " ");
      if (field.kind === "choice") {
        const option = field.options.find(([label]) => label === value)!;
        const [x, top] = option[1];
        const y = height - top;
        page.drawLine({ start: { x: x - 1.5, y }, end: { x: x - 0.4, y: y - 1.3 }, thickness: 0.7, color: ink });
        page.drawLine({ start: { x: x - 0.4, y: y - 1.3 }, end: { x: x + 1.7, y: y + 1.6 }, thickness: 0.7, color: ink });
      } else {
        const [x, baseline, maxWidth] = field.line;
        const text = field.kind === "date" ? value.split("-").reverse().join("/") : value;
        let width: number;
        try {
          width = font.widthOfTextAtSize(text, 7.5);
        } catch {
          throw new OneAllianceFieldError(field.id, "El PDF no admite uno de los caracteres de este campo.");
        }
        const size = Math.min(7.5, 7.5 * maxWidth / Math.max(width, 1));
        if (size < 5.5) throw new OneAllianceFieldError(field.id, "Abrevia el texto para que quepa en el formulario.");
        page.drawText(text, { x, y: height - baseline, font, size, color: ink });
      }
    }
  }
  document.setTitle("Formulario de conocimiento de persona física - One Alliance");
  return document.save();
}

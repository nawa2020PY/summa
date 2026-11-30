import csv
from datetime import date, datetime
from io import BytesIO, StringIO
from xml.sax.saxutils import escape

from flask import send_file


def display(value):
    if value is None:
        return ""
    if isinstance(value, bool):
        return "Sí" if value else "No"
    if isinstance(value, datetime):
        return value.strftime("%d/%m/%Y %H:%M")
    if isinstance(value, date):
        return value.strftime("%d/%m/%Y")
    return str(value)


def export_listing(fmt, section, title, keys, records, places, format_decimal, header_labels=None):
    buffer = BytesIO()
    labels = [header_labels[key] if header_labels else key.replace("_", " ").capitalize() for key in keys]
    if fmt == "csv":
        output = StringIO(newline="")
        writer = csv.writer(output, delimiter=";")
        writer.writerow(labels)
        for record in records:
            line = []
            for key in keys:
                value = record[key]
                precision = places(key, record)
                if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
                    value = "'" + value
                if precision is not None and value is not None:
                    line.append(f"{value:.{precision}f}".replace(".", ","))
                else:
                    line.append(display(value))
            writer.writerow(line)
        buffer.write(output.getvalue().encode("utf-8-sig"))
    elif fmt == "xlsx":
        from openpyxl import Workbook
        from openpyxl.cell import WriteOnlyCell
        from openpyxl.styles import Font
        from openpyxl.utils import get_column_letter

        book = Workbook(write_only=True)
        sheet = book.create_sheet("Registros")
        sheet.freeze_panes = "A2"
        for index, label in enumerate(labels, 1):
            sheet.column_dimensions[get_column_letter(index)].width = max(16, len(label) + 4)
        header = [WriteOnlyCell(sheet, value=label) for label in labels]
        for cell in header:
            cell.font = Font(bold=True, color="083C46")
        sheet.append(header)
        for record in records:
            line = []
            for key in keys:
                value = record[key]
                if isinstance(value, (date, bool)):
                    value = display(value)
                cell = WriteOnlyCell(sheet, value=value)
                precision = places(key, record)
                if precision is not None:
                    cell.number_format = "#,##0" + ("." + "0" * precision if precision else "")
                if isinstance(value, str):
                    cell.data_type = "s"
                line.append(cell)
            sheet.append(line)
        book.save(buffer)
    else:
        from reportlab.lib import colors
        from reportlab.lib.pagesizes import A4, landscape
        from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
        from reportlab.platypus import LongTable, Paragraph, SimpleDocTemplate, Spacer

        page = SimpleDocTemplate(buffer, pagesize=landscape(A4), leftMargin=24, rightMargin=24,
                                 topMargin=22, bottomMargin=22, title=title)
        cell_style = ParagraphStyle("Cell", fontName="Helvetica", fontSize=6, leading=7.5, splitLongWords=True)
        heading_style = ParagraphStyle("Header", parent=cell_style, fontName="Helvetica-Bold",
                                       textColor=colors.white)
        grid = [[Paragraph(escape(label), heading_style) for label in labels]]
        def cell_text(key, record):
            precision = places(key, record)
            return display(record[key]) if precision is None or record[key] is None else format_decimal(record[key], precision)
        grid.extend([Paragraph(escape(cell_text(key, record)), cell_style) for key in keys] for record in records)
        width = page.width / len(keys)
        table = LongTable(grid, colWidths=[width] * len(keys), repeatRows=1, splitInRow=1)
        table.setStyle([("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#083C46")),
                        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f2f4f4")]),
                        ("GRID", (0, 0), (-1, -1), .3, colors.HexColor("#c4cbcc")),
                        ("TOPPADDING", (0, 0), (-1, -1), 2),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
                        ("VALIGN", (0, 0), (-1, -1), "TOP")])
        page.build([Paragraph(escape(title), getSampleStyleSheet()["Heading1"]), Spacer(1, 8), table])
    buffer.seek(0)
    return send_file(buffer, as_attachment=True, download_name=f"{section}.{fmt}")


def export_stock_count(count, articles, filters, adjustments=None):
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_RIGHT
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.platypus import Image, LongTable, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    output = BytesIO()
    result = adjustments is not None
    title = f"{'Resultado del Conteo Nro.' if result else 'Conteo de Stock Nro.'} {count['id']}"
    document = SimpleDocTemplate(output, pagesize=A4, title=title,
                                 leftMargin=34, rightMargin=34, topMargin=32, bottomMargin=42)
    brand = colors.HexColor("#083C46")
    rule = colors.HexColor("#B8C6C8")
    body = ParagraphStyle("CountBody", fontName="Helvetica", fontSize=9, leading=12, textColor=brand)
    strong = ParagraphStyle("CountStrong", parent=body, fontName="Helvetica-Bold")
    heading = ParagraphStyle("CountTitle", parent=strong, fontSize=20, leading=24, alignment=TA_RIGHT)
    header = ParagraphStyle("CountColumn", parent=strong, textColor=colors.white)

    def paragraph(text, style=body):
        return Paragraph(escape(display(text)), style)

    company = [paragraph(count["empresa"], strong)]
    if count["logo_imagen"]:
        logo = Image(BytesIO(bytes(count["logo_imagen"])))
        scale = min(100 / logo.imageWidth, 38 / logo.imageHeight)
        logo.drawWidth, logo.drawHeight = logo.imageWidth * scale, logo.imageHeight * scale
        logo.hAlign = "LEFT"
        company = [logo, Spacer(1, 5), *company]
    masthead = Table([[company, paragraph(title, heading)]], colWidths=[180, 335],
                     style=TableStyle([("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                                       ("LINEBELOW", (0, 0), (-1, -1), 1, brand),
                                       ("BOTTOMPADDING", (0, 0), (-1, -1), 9)]))
    filter_values = dict(filters)
    left = [("Fecha", display(count["fecha"])), ("Depósito", count["deposito_nombre"]),
            ("Grupo de artículo", filter_values.get("Grupo de artículo", "—")),
            ("Tipo de conteo", filter_values.get("Tipo de conteo", "—"))]
    right = [(label, filter_values.get(label, "—")) for label in ("Área", "Rubro", "Subrubro")]
    right.append(("", ""))
    info_rows = [[paragraph(label, strong), paragraph(value), "",
                  paragraph(right_label, strong), paragraph(right_value)]
                 for (label, value), (right_label, right_value) in zip(left, right)]
    info = Table(info_rows, colWidths=[90, 159, 17, 70, 179],
                 style=TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"),
                                   ("LINEBELOW", (0, 0), (1, -1), .35, rule),
                                   ("LINEBELOW", (3, 0), (4, 2), .35, rule)]))

    if result:
        columns = ("Código interno", "Código de barras", "Nombre", "Unidad", "Existencia", "Conteo", "Ajuste")
        keys = ("codigo", "barras", "nombre", "unidad", "existencia", "conteo", "ajuste")
        detail = count_result_table(articles, columns, keys, [56, 81, 148, 43, 63, 62, 62], paragraph, header, brand, rule)
        story = [masthead, Spacer(1, 10), info, Spacer(1, 10),
                 paragraph(f"Actualizó stock directamente: {count['resultado_stock']}", strong), Spacer(1, 8), detail]
        for adjustment in adjustments.values():
            section_title = f"{adjustment['tipo']} de Stock Nro. {adjustment['numero']}"
            section_heading = ParagraphStyle("CountAdjustment", parent=strong, fontSize=13, leading=16, keepWithNext=True)
            story.extend([Spacer(1, 20), paragraph(section_title, section_heading),
                          paragraph(adjustment["estado"], ParagraphStyle("CountAdjustmentStatus", parent=strong, keepWithNext=True)),
                          count_result_table(adjustment["filas"], ("Código", "Nombre", "Cantidad", "Unidad", "Costo unitario (PYG)"),
                                             ("codigo", "nombre", "cantidad", "unidad", "costo"),
                                             [75, 224, 67, 54, 95], paragraph, header, brand, rule)])
        if count["resultado_stock"] == "No" and not adjustments:
            story.extend([Spacer(1, 14), paragraph("Sin transacciones de ajuste vinculadas.")])

    else:
        columns = ("Código interno", "Código de barras", "Nombre", "Unidad", "Cantidad contada")
        data = [[paragraph(label, header) for label in columns]]
        for article in articles:
            data.append([paragraph(article[key]) for key in ("codigo", "barras", "nombre", "unidad")]
                        + [paragraph("________________")])
        total_row = len(data)
        data.append([paragraph(f"Total de artículos: {len(articles)}", strong), "", "", "", ""])
        signature = Table([[
            paragraph("Responsable del Conteo: ______________", strong),
            paragraph("Firma: ______________", strong),
            paragraph("Fecha del Conteo: ___ / ___ / ______", strong)
        ]], colWidths=[205, 120, 178])
        data.append([signature, "", "", "", ""])
        detail = LongTable(data, colWidths=[76, 94, 199, 49, 97], repeatRows=1, hAlign="CENTER")
        detail.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), brand),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("TOPPADDING", (0, 0), (-1, -1), 7),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
            ("LINEBELOW", (0, 1), (-1, total_row - 1), .4, rule),
            ("SPAN", (0, total_row), (-1, total_row)),
            ("SPAN", (0, total_row + 1), (-1, total_row + 1)),
            ("TOPPADDING", (0, total_row + 1), (-1, total_row + 1), 12),
            ("NOSPLIT", (0, max(0, total_row - 1)), (-1, total_row + 1)),
        ]))
        story = [masthead, Spacer(1, 10), info, Spacer(1, 16), detail]

    def page_footer(canvas, doc):
        canvas.setStrokeColor(rule)
        canvas.line(40, 35, A4[0] - 40, 35)
        canvas.setFillColor(brand)
        canvas.setFont("Helvetica", 8)
        canvas.drawString(40, 23, title)
        canvas.drawRightString(A4[0] - 40, 23, f"Página {doc.page}")

    document.build(story,
                   onFirstPage=page_footer, onLaterPages=page_footer)
    output.seek(0)
    return send_file(output, mimetype="application/pdf", download_name=f"{'Resultado_Conteo' if result else 'Conteo_de_Stock'}_{count['id']}.pdf",
                     max_age=0)


def count_result_table(records, columns, keys, widths, paragraph, header, brand, rule):
    from reportlab.platypus import LongTable, TableStyle

    data = [[paragraph(label, header) for label in columns]]
    data.extend([paragraph(line[key]) for key in keys] for line in records)
    table = LongTable(data, colWidths=widths, repeatRows=1, hAlign="CENTER")
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), brand),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LINEBELOW", (0, 1), (-1, -1), .4, rule),
    ]))
    return table

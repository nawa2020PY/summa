import csv
import io
import re
from zipfile import ZIP_DEFLATED, ZipFile


def build_import_row(record, purchase, taxes):
    number = r"[0-9]{3}-[0-9]{3}-[0-9]{7,8}"
    stamp = r"[0-9]{8}"
    credit = record["tipo"] == "Nota de crédito"
    if not re.fullmatch(number, record["numero"] or "") or not re.fullmatch(stamp, record["timbrado"] or ""):
        raise ValueError("Revisá el número legal y el timbrado.")
    original = (record["numero_origen"] or "", record["timbrado_origen"] or "") if credit else ("","")
    if credit and (not re.fullmatch(number,original[0]) or not re.fullmatch(stamp,original[1])):
        raise ValueError("Faltan el número legal y el timbrado del comprobante asociado.")
    if record["moneda"] != "PYG":
        raise ValueError("Esta exportación admite comprobantes en guaraníes.")
    condition = {"Contado":1,"Crédito":2,"Cuotas":2}.get(record["condicion"])
    if condition is None and not credit:
        raise ValueError("Revisá la condición de pago.")
    document = (record["documento"] or "").strip()
    identity = record["identificacion"]
    if identity == "RUC" and re.fullmatch(r"[0-9]{1,19}(?:-[0-9])?",document):
        identification, document = 11, document.split("-")[0]
    elif not purchase and identity == "CI" and re.fullmatch(r"[0-9]{1,20}",document):
        identification = 12
    elif not purchase and not document and record["consumidor_final"]:
        identification, document = 15, "SIN NOMBRE"
    else:
        raise ValueError("Revisá el tipo y el número de identificación del tercero.")
    amounts = (record["gravado10"],record["gravado5"],record["exento"],record["total"])
    if (any(value < 0 or value != int(value) or len(str(int(value)))>20 for value in amounts)
            or not amounts[-1] or sum(amounts[:-1])!=amounts[-1]):
        raise ValueError("Revisá los montos por tasa y el total en guaraníes.")
    return (2 if purchase else 1,identification,document,"",110 if credit else 109,
            record["emision"].strftime("%d/%m/%Y"),record["timbrado"],record["numero"],
            *map(int,amounts),condition or "", "N",*taxes,*(("N",) if purchase else ()),*original)


def zip_import_rows(stem, entries):
    if not 1 <= len(entries) <= 5000:
        raise ValueError("El lote debe contener entre 1 y 5.000 comprobantes.")
    content = io.StringIO(newline="")
    csv.writer(content, delimiter="\t", lineterminator="\r\n").writerows(entries)
    archive = io.BytesIO()
    with ZipFile(archive,"w",compression=ZIP_DEFLATED) as output:
        output.writestr(stem+".txt",content.getvalue().encode("utf-8"))
    return archive.getvalue()

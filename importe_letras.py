"""Importes de factura en castellano para el ticket."""

UNIDADES = (
    "cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve",
    "diez", "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete",
    "dieciocho", "diecinueve", "veinte", "veintiuno", "veintidós", "veintitrés",
    "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve",
)
DECENAS = ("", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa")
CENTENAS = ("", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos",
            "seiscientos", "setecientos", "ochocientos", "novecientos")
ESCALAS = ((10**18, "trillón", "trillones"), (10**12, "billón", "billones"),
           (10**6, "millón", "millones"), (1000, "mil", "mil"))
MONEDAS = {"PYG": ("guaraní", "guaraníes"), "USD": ("dólar estadounidense", "dólares estadounidenses"),
           "EUR": ("euro", "euros"), "BRL": ("real brasileño", "reales brasileños")}


def entero_en_letras(number, apocope=False):
    if number < 30:
        if apocope and number in (1, 21):
            return "un" if number == 1 else "veintiún"
        return UNIDADES[number]
    if number < 100:
        tens, rest = divmod(number, 10)
        return DECENAS[tens] + (f" y {entero_en_letras(rest, apocope)}" if rest else "")
    if number < 1000:
        hundreds, rest = divmod(number, 100)
        if number == 100:
            return "cien"
        return CENTENAS[hundreds] + (f" {entero_en_letras(rest, apocope)}" if rest else "")
    for scale, singular, plural in ESCALAS:
        if number >= scale:
            groups, rest = divmod(number, scale)
            prefix = singular if scale == 1000 and groups == 1 else (
                f"{entero_en_letras(groups, True)} {singular if groups == 1 else plural}"
            )
            return prefix + (f" {entero_en_letras(rest, apocope)}" if rest else "")


def importe_en_letras(amount, currency, precision):
    factor = 10 ** precision
    whole, fraction = divmod(int(abs(amount) * factor), factor)
    names = MONEDAS.get(currency, (currency, currency))
    name = names[whole != 1]
    separator = " de " if whole and whole % 10**6 == 0 else " "
    words = entero_en_letras(whole, True) + separator + name
    if precision:
        words += f" con {fraction:0{precision}d}/{factor}"
    return "menos " + words if amount < 0 else words

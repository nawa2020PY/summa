// Formatos de celda del modelo de estados financieros.
export const financialXlsxStyles = String.raw`<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xml:space="preserve">
  <numFmts count="2">
    <numFmt numFmtId="164" formatCode="#,##0_);[Red]-#,##0_)"/>
    <numFmt numFmtId="165" formatCode="#,##0.00;[Red]-#,##0.00"/>
  </numFmts>
  <fonts count="7">
    <font>
      <b val="0"/>
      <i val="0"/>
      <strike val="0"/>
      <u val="none"/>
      <sz val="8"/>
      <color rgb="FF000000"/>
      <name val="Arial"/>
    </font>
    <font>
      <b val="1"/>
      <i val="0"/>
      <strike val="0"/>
      <u val="none"/>
      <sz val="11"/>
      <color rgb="FF000000"/>
      <name val="Arial"/>
    </font>
    <font>
      <b val="1"/>
      <i val="0"/>
      <strike val="0"/>
      <u val="none"/>
      <sz val="8.5"/>
      <color rgb="FF000000"/>
      <name val="Arial"/>
    </font>
    <font>
      <b val="0"/>
      <i val="0"/>
      <strike val="0"/>
      <u val="none"/>
      <sz val="8.5"/>
      <color rgb="FF000000"/>
      <name val="Arial"/>
    </font>
    <font>
      <b val="1"/>
      <i val="0"/>
      <strike val="0"/>
      <u val="none"/>
      <sz val="8"/>
      <color rgb="FF000000"/>
      <name val="Arial"/>
    </font>
    <font>
      <b val="1"/>
      <i val="0"/>
      <strike val="0"/>
      <u val="none"/>
      <sz val="9"/>
      <color rgb="FF000000"/>
      <name val="Arial"/>
    </font>
    <font>
      <b val="0"/>
      <i val="0"/>
      <strike val="0"/>
      <u val="none"/>
      <sz val="9"/>
      <color rgb="FF000000"/>
      <name val="Arial"/>
    </font>
  </fonts>
  <fills count="7">
    <fill>
      <patternFill patternType="none"/>
    </fill>
    <fill>
      <patternFill patternType="gray125">
        <fgColor rgb="FFFFFFFF"/>
        <bgColor rgb="FF000000"/>
      </patternFill>
    </fill>
    <fill>
      <patternFill patternType="solid">
        <fgColor rgb="FFfa4c27"/>
        <bgColor rgb="FFfa4c27"/>
      </patternFill>
    </fill>
    <fill>
      <patternFill patternType="solid">
        <fgColor rgb="FFFF0006"/>
        <bgColor rgb="FFFF0006"/>
      </patternFill>
    </fill>
    <fill>
      <patternFill patternType="solid">
        <fgColor rgb="FFBEBEBE"/>
        <bgColor rgb="FFBEBEBE"/>
      </patternFill>
    </fill>
    <fill>
      <patternFill patternType="solid">
        <fgColor rgb="FFDDDDDD"/>
        <bgColor rgb="FFDDDDDD"/>
      </patternFill>
    </fill>
    <fill>
      <patternFill patternType="solid">
        <fgColor rgb="FFBFBFBF"/>
        <bgColor rgb="FFBFBFBF"/>
      </patternFill>
    </fill>
  </fills>
  <borders count="3">
    <border/>
    <border>
      <left style="thin">
        <color rgb="FF000000"/>
      </left>
      <right style="thin">
        <color rgb="FF000000"/>
      </right>
      <top style="thin">
        <color rgb="FF000000"/>
      </top>
      <bottom style="thin">
        <color rgb="FF000000"/>
      </bottom>
    </border>
    <border>
      <bottom style="thin">
        <color rgb="FF000000"/>
      </bottom>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="24">
    <xf xfId="0" fontId="0" numFmtId="0" fillId="0" borderId="0" applyFont="0" applyNumberFormat="0" applyFill="0" applyBorder="0" applyAlignment="0">
      <alignment horizontal="general" vertical="center" textRotation="0" wrapText="false" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="1" numFmtId="0" fillId="0" borderId="0" applyFont="1" applyNumberFormat="0" applyFill="0" applyBorder="0" applyAlignment="1">
      <alignment horizontal="center" vertical="center" textRotation="0" wrapText="false" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="2" numFmtId="0" fillId="0" borderId="0" applyFont="1" applyNumberFormat="0" applyFill="0" applyBorder="0" applyAlignment="1">
      <alignment horizontal="center" vertical="center" textRotation="0" wrapText="false" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="3" numFmtId="0" fillId="2" borderId="0" applyFont="1" applyNumberFormat="0" applyFill="1" applyBorder="0" applyAlignment="1">
      <alignment horizontal="center" vertical="center" textRotation="0" wrapText="false" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="0" numFmtId="0" fillId="0" borderId="1" applyFont="0" applyNumberFormat="0" applyFill="0" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center" textRotation="0" wrapText="false" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="2" numFmtId="0" fillId="0" borderId="2" applyFont="1" applyNumberFormat="0" applyFill="0" applyBorder="1" applyAlignment="0">
      <alignment horizontal="general" vertical="center" textRotation="0" wrapText="false" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="4" numFmtId="0" fillId="0" borderId="0" applyFont="1" applyNumberFormat="0" applyFill="0" applyBorder="0" applyAlignment="0">
      <alignment horizontal="general" vertical="center" textRotation="0" wrapText="false" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="4" numFmtId="164" fillId="0" borderId="0" applyFont="1" applyNumberFormat="1" applyFill="0" applyBorder="0" applyAlignment="1">
      <alignment horizontal="right" vertical="center" textRotation="0" wrapText="false" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="0" numFmtId="164" fillId="0" borderId="0" applyFont="0" applyNumberFormat="1" applyFill="0" applyBorder="0" applyAlignment="1">
      <alignment horizontal="right" vertical="center" textRotation="0" wrapText="false" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="0" numFmtId="0" fillId="3" borderId="0" applyFont="0" applyNumberFormat="0" applyFill="1" applyBorder="0" applyAlignment="0">
      <alignment horizontal="general" vertical="center" textRotation="0" wrapText="false" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="0" numFmtId="0" fillId="0" borderId="0" applyFont="0" applyNumberFormat="0" applyFill="0" applyBorder="0" applyAlignment="1">
      <alignment horizontal="right" vertical="center" textRotation="0" wrapText="false" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="5" numFmtId="0" fillId="4" borderId="1" applyFont="1" applyNumberFormat="0" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="left" vertical="center" textRotation="0" wrapText="false" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="6" numFmtId="0" fillId="0" borderId="1" applyFont="1" applyNumberFormat="0" applyFill="0" applyBorder="1" applyAlignment="1">
      <alignment horizontal="left" vertical="center" textRotation="0" wrapText="false" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="6" numFmtId="164" fillId="0" borderId="1" applyFont="1" applyNumberFormat="1" applyFill="0" applyBorder="1" applyAlignment="1">
      <alignment horizontal="right" vertical="center" textRotation="0" wrapText="false" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="5" numFmtId="164" fillId="4" borderId="1" applyFont="1" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="right" vertical="center" textRotation="0" wrapText="false" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="2" numFmtId="0" fillId="4" borderId="1" applyFont="1" applyNumberFormat="0" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="left" vertical="center" textRotation="0" wrapText="false" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="2" numFmtId="0" fillId="4" borderId="1" applyFont="1" applyNumberFormat="0" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center" textRotation="0" wrapText="false" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="3" numFmtId="0" fillId="0" borderId="1" applyFont="1" applyNumberFormat="0" applyFill="0" applyBorder="1" applyAlignment="1">
      <alignment horizontal="left" vertical="center" textRotation="0" wrapText="false" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="3" numFmtId="164" fillId="0" borderId="1" applyFont="1" applyNumberFormat="1" applyFill="0" applyBorder="1" applyAlignment="1">
      <alignment horizontal="right" vertical="center" textRotation="0" wrapText="false" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="2" numFmtId="0" fillId="5" borderId="1" applyFont="1" applyNumberFormat="0" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="left" vertical="center" textRotation="0" wrapText="true" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="2" numFmtId="164" fillId="5" borderId="1" applyFont="1" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="right" vertical="center" textRotation="0" wrapText="false" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="2" numFmtId="0" fillId="6" borderId="1" applyFont="1" applyNumberFormat="0" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center" textRotation="0" wrapText="true" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="3" numFmtId="164" fillId="0" borderId="0" applyFont="1" applyNumberFormat="1" applyFill="0" applyBorder="0" applyAlignment="1">
      <alignment horizontal="right" vertical="center" textRotation="0" wrapText="false" shrinkToFit="false"/>
    </xf>
    <xf xfId="0" fontId="0" numFmtId="165" fillId="0" borderId="0" applyNumberFormat="1" applyAlignment="1">
      <alignment horizontal="right" vertical="center"/>
    </xf>
  </cellXfs>
  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
  <dxfs count="0"/>
  <tableStyles defaultTableStyle="TableStyleMedium9" defaultPivotStyle="PivotTableStyle1"/>
</styleSheet>`;

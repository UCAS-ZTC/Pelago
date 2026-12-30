#!/usr/bin/env python3
"""
OOXML (ECMA-376 / ISO 29500 Transitional + OPC) XSD & structural validator for QA.
Validates .docx, .xlsx, .pptx (and embedded .xlsx packages inside .pptx) against:
  1. Official ECMA-376 Transitional + OPC XSD schemas (with MCE mc:AlternateContent / mc:Ignorable handling)
  2. Public Microsoft Office extension XSDs (when present in --xsd-dir)
  3. Package & semantic invariants (Content_Types, .rels targets/types/unused rIds, unique IDs,
     sharedStrings & styles index bounds, definedNames sheet refs, sldId/sldLayoutId/sldMasterId,
     unique master themes, embedded chart workbooks).
"""
from __future__ import annotations

import argparse
import atexit
import copy
import glob
import io
import json
import os
import posixpath
import re
import shutil
import sys
import tempfile
import urllib.parse
import zipfile
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Set, Tuple

from lxml import etree as ET

# Namespaces
NS_CT = "http://schemas.openxmlformats.org/package/2006/content-types"
NS_REL_PKG = "http://schemas.openxmlformats.org/package/2006/relationships"
NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
NS_CP = "http://schemas.openxmlformats.org/package/2006/metadata/core-properties"
NS_EP = "http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"
NS_CUST = "http://schemas.openxmlformats.org/officeDocument/2006/custom-properties"
NS_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
NS_S = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
NS_P = "http://schemas.openxmlformats.org/presentationml/2006/main"
NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main"
NS_C = "http://schemas.openxmlformats.org/drawingml/2006/chart"
NS_CDR = "http://schemas.openxmlformats.org/drawingml/2006/chartDrawing"
NS_XDR = "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"
NS_WP = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
NS_PIC = "http://schemas.openxmlformats.org/drawingml/2006/picture"
NS_DGM = "http://schemas.openxmlformats.org/drawingml/2006/diagram"
NS_LC = "http://schemas.openxmlformats.org/drawingml/2006/lockedCanvas"
NS_M = "http://schemas.openxmlformats.org/officeDocument/2006/math"
NS_V = "urn:schemas-microsoft-com:vml"
NS_O = "urn:schemas-microsoft-com:office:office"
NS_W10 = "urn:schemas-microsoft-com:office:word"
NS_X10 = "urn:schemas-microsoft-com:office:excel"
NS_PVML = "urn:schemas-microsoft-com:office:powerpoint"
NS_MC = "http://schemas.openxmlformats.org/markup-compatibility/2006"
NS_XML = "http://www.w3.org/XML/1998/namespace"
NS_XSI = "http://www.w3.org/2001/XMLSchema-instance"
NS_DC = "http://purl.org/dc/elements/1.1/"
NS_DCTERMS = "http://purl.org/dc/terms/"
NS_DCMITYPE = "http://purl.org/dc/dcmitype/"
NS_VT = "http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"
NS_DS = "http://schemas.openxmlformats.org/officeDocument/2006/customXml"
NS_SL = "http://schemas.openxmlformats.org/schemaLibrary/2006/main"
NS_B = "http://schemas.openxmlformats.org/officeDocument/2006/bibliography"
NS_AC = "http://schemas.openxmlformats.org/officeDocument/2006/characteristics"
NS_ST = "http://schemas.openxmlformats.org/officeDocument/2006/sharedTypes"

CORE_UNDERSTOOD_NS: Set[str] = {
    NS_CT, NS_REL_PKG, NS_R, NS_CP, NS_EP, NS_CUST,
    NS_W, NS_S, NS_P, NS_A, NS_C, NS_CDR, NS_XDR, NS_WP, NS_PIC,
    NS_DGM, NS_LC, NS_M, NS_V, NS_O, NS_W10, NS_X10, NS_PVML,
    NS_XML, NS_XSI, NS_DC, NS_DCTERMS, NS_DCMITYPE, NS_VT,
    NS_DS, NS_SL, NS_B, NS_AC, NS_ST,
}

# Relationships that OOXML allows without an explicit r:id attribute in the owner XML part.
IMPLICIT_REL_SUFFIXES: Set[str] = {
    "/officedocument",
    "/metadata/core-properties",
    "/extended-properties",
    "/custom-properties",
    "/metadata/thumbnail",
    "/styles",
    "/styleswitheffects",
    "/numbering",
    "/settings",
    "/websettings",
    "/fonttable",
    "/theme",
    "/themeoverride",
    "/footnotes",
    "/endnotes",
    "/comments",
    "/commentsextended",
    "/commentsids",
    "/commentsextensible",
    "/people",
    "/sharedstrings",
    "/calcchain",
    "/connections",
    "/externallink",
    "/pivotcachedefinition",
    "/pivotcacherecords",
    "/pivottable",
    "/presprops",
    "/viewprops",
    "/tablestyles",
    "/slidelayout",
    "/slidemaster",
    "/notesslide",
    "/notesmaster",
    "/handoutmaster",
    "/tags",
    "/commentauthors",
    "/printersettings",
    "/vmldrawing",
    "/customxml",
    "/customxmlprops",
    "/chartusershapes",
    "/chartcolorstyle",
    "/chartstyle",
    "/threadedcomments",
    "/person",
    "/metadata",
    "/glossarydocument",
}

# Relationship reference attributes in OOXML.
REL_ATTRS = {
    f"{{{NS_R}}}id",
    f"{{{NS_R}}}embed",
    f"{{{NS_R}}}link",
    f"{{{NS_R}}}blip",
    f"{{{NS_R}}}dm",
    f"{{{NS_R}}}lo",
    f"{{{NS_R}}}qs",
    f"{{{NS_R}}}cs",
    f"{{{NS_R}}}href",
    f"{{{NS_R}}}pict",
}

# Expected relationship type suffixes for explicit XML references: (parent_tag, attr) -> allowed type suffixes
EXPECTED_REL_TYPE: Dict[Tuple[str, str], Set[str]] = {
    (f"{{{NS_P}}}sldId", f"{{{NS_R}}}id"): {"/slide"},
    (f"{{{NS_P}}}sldMasterId", f"{{{NS_R}}}id"): {"/slidemaster"},
    (f"{{{NS_P}}}notesMasterId", f"{{{NS_R}}}id"): {"/notesmaster"},
    (f"{{{NS_P}}}handoutMasterId", f"{{{NS_R}}}id"): {"/handoutmaster"},
    (f"{{{NS_P}}}sldLayoutId", f"{{{NS_R}}}id"): {"/slidelayout"},
    (f"{{{NS_A}}}blip", f"{{{NS_R}}}embed"): {"/image", "/media", "/audio", "/video"},
    (f"{{{NS_A}}}blip", f"{{{NS_R}}}link"): {"/image", "/media", "/audio", "/video"},
    (f"{{{NS_C}}}chart", f"{{{NS_R}}}id"): {"/chart"},
    (f"{{{NS_C}}}externalData", f"{{{NS_R}}}id"): {"/package", "/oleobject", "/worksheet"},
    (f"{{{NS_W}}}headerReference", f"{{{NS_R}}}id"): {"/header"},
    (f"{{{NS_W}}}footerReference", f"{{{NS_R}}}id"): {"/footer"},
    (f"{{{NS_W}}}hyperlink", f"{{{NS_R}}}id"): {"/hyperlink"},
    (f"{{{NS_S}}}sheet", f"{{{NS_R}}}id"): {"/worksheet", "/chartsheet", "/dialogsheet"},
    (f"{{{NS_S}}}drawing", f"{{{NS_R}}}id"): {"/drawing"},
    (f"{{{NS_S}}}tablePart", f"{{{NS_R}}}id"): {"/table"},
    (f"{{{NS_S}}}legacyDrawing", f"{{{NS_R}}}id"): {"/vmldrawing"},
    (f"{{{NS_S}}}hyperlink", f"{{{NS_R}}}id"): {"/hyperlink"},
    (f"{{{NS_A}}}hlinkClick", f"{{{NS_R}}}id"): {"/hyperlink", "/slide", "/hlink"},
    (f"{{{NS_A}}}hlinkHover", f"{{{NS_R}}}id"): {"/hyperlink", "/slide", "/hlink"},
}


@dataclass
class Issue:
    part: str
    category: str
    message: str
    line: Optional[int] = None
    severity: str = "error"  # error | info


@dataclass
class FileReport:
    path: str
    parts_checked: int = 0
    xsd_validated: int = 0
    ms_ext_validated: int = 0
    skipped_ext_parts: List[str] = field(default_factory=list)
    issues: List[Issue] = field(default_factory=list)


class LocalXsdResolver(ET.Resolver):
    def __init__(self, xsd_dir: str) -> None:
        super().__init__()
        self.by_basename: Dict[str, str] = {}
        self.by_tns: Dict[str, str] = {}
        # Prefer transitional & opc & w3c over ms-ext for core basenames
        for sub in ("w3c", "opc", "transitional", "ms-ext", ""):
            root_dir = os.path.join(xsd_dir, sub) if sub else xsd_dir
            if not os.path.isdir(root_dir):
                continue
            for p in sorted(glob.glob(os.path.join(root_dir, "*.xsd"))):
                bn = os.path.basename(p)
                if bn not in self.by_basename:
                    self.by_basename[bn] = p
                try:
                    doc = ET.parse(p)
                    tns = doc.getroot().get("targetNamespace")
                    if tns and tns not in self.by_tns:
                        self.by_tns[tns] = p
                except Exception:
                    pass

    def resolve(self, system_url, public_id, context):
        if not system_url:
            return None
        bn = os.path.basename(system_url.split("?")[0].split("#")[0])
        if bn in self.by_basename:
            return self.resolve_filename(self.by_basename[bn], context)
        if os.path.isfile(system_url):
            return self.resolve_filename(system_url, context)
        return None


class SchemaRegistry:
    def __init__(self, xsd_dir: str) -> None:
        self.xsd_dir = os.path.abspath(xsd_dir)
        self.resolver = LocalXsdResolver(self.xsd_dir)
        self.parser = ET.XMLParser(resolve_entities=False, no_network=True)
        self.parser.resolvers.add(self.resolver)
        self._cache: Dict[str, Optional[ET.XMLSchema]] = {}
        self._load_errors: Dict[str, str] = {}
        self._patched_ext_dir: Optional[str] = None

    def _prepare_ext_xsd(self, orig_path: str) -> Optional[str]:
        """Fixes missing <xsd:import> / redundant self-import in Apache POI MS-ext XSDs in a cleaned temp dir."""
        if self._patched_ext_dir is None:
            self._patched_ext_dir = tempfile.mkdtemp(prefix="wf_ooxml_ext_xsd_")
            atexit.register(shutil.rmtree, self._patched_ext_dir, True)
        out_path = os.path.join(self._patched_ext_dir, os.path.basename(orig_path))
        if os.path.exists(out_path):
            return out_path
        doc = ET.parse(orig_path)
        root = doc.getroot()
        tns = root.get("targetNamespace", "")
        xsd_ns = "http://www.w3.org/2001/XMLSchema"
        existing_imports: Set[str] = set()
        for child in list(root):
            if child.tag == f"{{{xsd_ns}}}import":
                ins = child.get("namespace", "")
                if ins == tns:
                    root.remove(child)
                    continue
                existing_imports.add(ins)
        # Add missing imports for every declared namespace prefix that resolves to a known local XSD
        to_add: List[Tuple[str, str]] = []
        for pfx, ns in root.nsmap.items():
            if not ns or ns in (xsd_ns, tns) or ns in existing_imports:
                continue
            if ns == NS_XML and "xml.xsd" in self.resolver.by_basename:
                to_add.append((ns, self.resolver.by_basename["xml.xsd"]))
            elif ns in self.resolver.by_tns:
                target_file = self.resolver.by_tns[ns]
                if "ms-ext" in target_file:
                    target_file = self._prepare_ext_xsd(target_file) or target_file
                to_add.append((ns, target_file))
        for ins, loc in reversed(to_add):
            imp = ET.Element(f"{{{xsd_ns}}}import", namespace=ins, schemaLocation=loc)
            root.insert(0, imp)
        doc.write(out_path, xml_declaration=True, encoding="utf-8")
        return out_path

    def _compile_wrapper(self, key: str, imports: List[Tuple[str, str]], patch_ext: bool = False) -> Optional[ET.XMLSchema]:
        if key in self._cache:
            return self._cache[key]
        lines = ['<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema">']
        seen_ns: Set[str] = set()
        xml_xsd = self.resolver.by_basename.get("xml.xsd")
        if xml_xsd:
            lines.append(f'<xsd:import namespace="{NS_XML}" schemaLocation="{xml_xsd}"/>')
            seen_ns.add(NS_XML)
        for ns, fname in imports:
            if ns in seen_ns:
                continue
            path = self.resolver.by_basename.get(fname) or self.resolver.by_tns.get(ns)
            if not path:
                continue
            if patch_ext and "ms-ext" in path:
                path = self._prepare_ext_xsd(path) or path
            lines.append(f'<xsd:import namespace="{ns}" schemaLocation="{path}"/>')
            seen_ns.add(ns)
        lines.append("</xsd:schema>")
        try:
            doc = ET.fromstring("".join(lines).encode("utf-8"), parser=self.parser)
            schema = ET.XMLSchema(doc)
            self._cache[key] = schema
            return schema
        except Exception as exc:
            self._load_errors[key] = str(exc)
            self._cache[key] = None
            return None

    def schema_for_namespace(self, ns: str) -> Tuple[Optional[ET.XMLSchema], bool]:
        """Returns (XMLSchema | None, is_ms_extension)."""
        # Core ECMA-376 Transitional + OPC schemas
        core_map: Dict[str, List[Tuple[str, str]]] = {
            NS_CT: [(NS_CT, "opc-contentTypes.xsd")],
            NS_REL_PKG: [(NS_REL_PKG, "opc-relationships.xsd")],
            NS_CP: [
                (NS_DC, "dc.xsd"),
                (NS_DCTERMS, "dcterms.xsd"),
                (NS_DCMITYPE, "dcmitype.xsd"),
                (NS_CP, "opc-coreProperties.xsd"),
            ],
            NS_EP: [(NS_EP, "shared-documentPropertiesExtended.xsd")],
            NS_CUST: [(NS_CUST, "shared-documentPropertiesCustom.xsd")],
            NS_W: [(NS_W, "wml.xsd"), (NS_V, "vml-main.xsd"), (NS_C, "dml-chart.xsd")],
            NS_S: [(NS_S, "sml.xsd"), (NS_XDR, "dml-spreadsheetDrawing.xsd"), (NS_V, "vml-main.xsd")],
            NS_P: [(NS_P, "pml.xsd"), (NS_C, "dml-chart.xsd"), (NS_V, "vml-main.xsd")],
            NS_A: [(NS_A, "dml-main.xsd")],
            NS_C: [(NS_C, "dml-chart.xsd")],
            NS_CDR: [(NS_CDR, "dml-chartDrawing.xsd")],
            NS_XDR: [(NS_XDR, "dml-spreadsheetDrawing.xsd"), (NS_C, "dml-chart.xsd")],
            NS_WP: [(NS_WP, "dml-wordprocessingDrawing.xsd")],
            NS_DGM: [(NS_DGM, "dml-diagram.xsd")],
            NS_DS: [(NS_DS, "shared-customXmlDataProperties.xsd")],
            NS_SL: [(NS_SL, "shared-customXmlSchemaProperties.xsd")],
            NS_B: [(NS_B, "shared-bibliography.xsd")],
            NS_AC: [(NS_AC, "shared-additionalCharacteristics.xsd")],
            NS_V: [(NS_V, "vml-main.xsd")],
        }
        if ns in core_map:
            return self._compile_wrapper(f"core:{ns}", core_map[ns]), False

        # Try MS extension XSD by targetNamespace
        if ns in self.resolver.by_tns:
            path = self.resolver.by_tns[ns]
            schema = self._compile_wrapper(f"ext:{ns}", [(ns, os.path.basename(path))], patch_ext=True)
            return schema, True
        return None, True


def qname_parts(tag: str) -> Tuple[str, str]:
    if tag.startswith("{"):
        ns, local = tag[1:].split("}", 1)
        return ns, local
    return "", tag


def split_prefixed_tokens(raw: str, nsmap: Dict[Optional[str], str]) -> Set[str]:
    out: Set[str] = set()
    for tok in raw.split():
        if tok in nsmap and nsmap[tok]:
            out.add(nsmap[tok])
    return out


def split_process_content(raw: str, nsmap: Dict[Optional[str], str]) -> Set[Tuple[str, str]]:
    out: Set[Tuple[str, str]] = set()
    for tok in raw.split():
        if ":" in tok:
            pfx, local = tok.split(":", 1)
            ns = nsmap.get(pfx)
            if ns:
                out.add((ns, local))
    return out


def preprocess_mce(
    root: ET._Element,
    understood_ns: Set[str],
    strip_unknown_ignorable: bool = True,
) -> ET._Element:
    """
    Applies ECMA-376 Part 3 Markup Compatibility & Extensibility preprocessing:
    - Resolves mc:AlternateContent by choosing the first Choice whose Requires
      namespaces are all in understood_ns, else Fallback.
    - Tracks inherited mc:Ignorable and mc:ProcessContent namespaces.
    - Removes ignorable elements/attributes outside understood_ns and strips mc:* attrs.
    """
    tree = copy.deepcopy(root)

    def walk(
        el: ET._Element,
        ignorable: Set[str],
        process_content: Set[Tuple[str, str]],
        inside_ext: bool = False,
    ) -> List[ET._Element]:
        # Skip comments / PIs
        if not isinstance(el.tag, str):
            return [el]

        ns, local = qname_parts(el.tag)
        cur_ign = set(ignorable)
        cur_pc = set(process_content)

        ign_attr = el.get(f"{{{NS_MC}}}Ignorable")
        if ign_attr:
            cur_ign |= split_prefixed_tokens(ign_attr, el.nsmap)
        pc_attr = el.get(f"{{{NS_MC}}}ProcessContent")
        if pc_attr:
            cur_pc |= split_process_content(pc_attr, el.nsmap)

        # Resolve mc:AlternateContent
        if ns == NS_MC and local == "AlternateContent":
            chosen: Optional[ET._Element] = None
            fallback: Optional[ET._Element] = None
            for child in list(el):
                if not isinstance(child.tag, str):
                    continue
                cns, clocal = qname_parts(child.tag)
                if cns == NS_MC and clocal == "Choice" and chosen is None:
                    req = child.get("Requires", "")
                    req_ns = split_prefixed_tokens(req, child.nsmap)
                    if req_ns and all(r in understood_ns for r in req_ns):
                        chosen = child
                elif cns == NS_MC and clocal == "Fallback" and fallback is None:
                    fallback = child
            branch = chosen if chosen is not None else fallback
            if branch is None:
                return []
            out: List[ET._Element] = []
            for grand in list(branch):
                out.extend(walk(grand, cur_ign, cur_pc, inside_ext))
            return out

        # Check if this element itself is ignorable & not understood.
        # Inside <ext> (CT_Extension uses xsd:any processContents="lax"), keep extension children
        # intact so we do not hollow out a valid <ext uri="..."> into an empty invalid <ext/>.
        if strip_unknown_ignorable and not inside_ext and ns and ns in cur_ign and ns not in understood_ns:
            if (ns, local) in cur_pc or (ns, "*") in cur_pc:
                out = []
                for child in list(el):
                    out.extend(walk(child, cur_ign, cur_pc, inside_ext))
                return out
            return []

        # Strip mc:* attributes and ignorable non-understood attributes
        for attr_name in list(el.attrib.keys()):
            ans, _ = qname_parts(attr_name)
            if ans == NS_MC:
                del el.attrib[attr_name]
            elif strip_unknown_ignorable and not inside_ext and ans and ans in cur_ign and ans not in understood_ns:
                del el.attrib[attr_name]

        child_inside_ext = inside_ext or (local == "ext" and ns in (NS_S, NS_P, NS_A, NS_C, NS_XDR))

        # Recurse into children
        new_children: List[ET._Element] = []
        changed = False
        for child in list(el):
            replaced = walk(child, cur_ign, cur_pc, child_inside_ext)
            if len(replaced) != 1 or replaced[0] is not child:
                changed = True
            new_children.extend(replaced)

        if changed:
            tail_text = el.text
            for child in list(el):
                el.remove(child)
            el.text = tail_text
            for nc in new_children:
                el.append(nc)

        return [el]

    res = walk(tree, set(), set())
    return res[0] if res else tree


def normalize_zip_path(path: str) -> str:
    p = path.replace("\\", "/")
    while p.startswith("/"):
        p = p[1:]
    return posixpath.normpath(p)


def rels_path_for(owner_part: str) -> str:
    if owner_part == "":
        return "_rels/.rels"
    d, base = posixpath.split(owner_part)
    return f"{d}/_rels/{base}.rels" if d else f"_rels/{base}.rels"


def owner_part_for_rels(rels_path: str) -> Optional[str]:
    if rels_path == "_rels/.rels":
        return ""
    m = re.match(r"^(.*)/_rels/([^/]+)\.rels$", rels_path)
    if m:
        return f"{m.group(1)}/{m.group(2)}"
    m2 = re.match(r"^_rels/([^/]+)\.rels$", rels_path)
    if m2:
        return m2.group(1)
    return None


def resolve_rel_target(owner_part: str, target: str) -> str:
    decoded = urllib.parse.unquote(target)
    if decoded.startswith("/"):
        return normalize_zip_path(decoded)
    base_dir = posixpath.dirname(owner_part) if owner_part else ""
    joined = posixpath.join(base_dir, decoded) if base_dir else decoded
    return normalize_zip_path(joined)


def parse_rels(data: bytes) -> List[Tuple[str, str, str, str]]:
    """Returns list of (id, type, target, targetMode)."""
    root = ET.fromstring(data)
    out = []
    for el in root:
        if isinstance(el.tag, str) and qname_parts(el.tag)[1] == "Relationship":
            out.append((
                el.get("Id", ""),
                el.get("Type", ""),
                el.get("Target", ""),
                el.get("TargetMode", ""),
            ))
    return out


def check_unique_cnvpr_ids(part: str, root: ET._Element, issues: List[Issue]) -> None:
    """Checks cNvPr/@id and wp:docPr/@id uniqueness within one XML part (post-MCE)."""
    seen_cnv: Dict[str, int] = {}
    seen_docpr: Dict[str, int] = {}
    for el in root.iter():
        if not isinstance(el.tag, str):
            continue
        ns, local = qname_parts(el.tag)
        if local == "cNvPr" and ns in (NS_P, NS_XDR, NS_CDR):
            val = el.get("id")
            if val is not None:
                if val in seen_cnv:
                    issues.append(Issue(
                        part, "id-unique",
                        f"Duplicate {local}/@id=\"{val}\" (also at line {seen_cnv[val]})",
                        el.sourceline,
                    ))
                else:
                    seen_cnv[val] = el.sourceline or 0
        elif local == "docPr" and ns == NS_WP:
            val = el.get("id")
            if val is not None:
                if val in seen_docpr:
                    issues.append(Issue(
                        part, "id-unique",
                        f"Duplicate wp:docPr/@id=\"{val}\" (also at line {seen_docpr[val]})",
                        el.sourceline,
                    ))
                else:
                    seen_docpr[val] = el.sourceline or 0


def check_docx_semantics(
    parts_xml: Dict[str, ET._Element],
    issues: List[Issue],
) -> None:
    # styles.xml: unique styleId
    styles_root = parts_xml.get("word/styles.xml")
    if styles_root is not None:
        seen_styles: Set[str] = set()
        for st in styles_root.findall(f"{{{NS_W}}}style"):
            sid = st.get(f"{{{NS_W}}}styleId")
            if sid:
                if sid in seen_styles:
                    issues.append(Issue("word/styles.xml", "id-unique", f"Duplicate w:styleId=\"{sid}\"", st.sourceline))
                seen_styles.add(sid)

    # numbering.xml: unique abstractNumId & numId, valid abstractNumId refs
    num_root = parts_xml.get("word/numbering.xml")
    valid_num_ids: Set[str] = {"0"}
    if num_root is not None:
        abs_ids: Set[str] = set()
        for an in num_root.findall(f"{{{NS_W}}}abstractNum"):
            aid = an.get(f"{{{NS_W}}}abstractNumId")
            if aid is not None:
                if aid in abs_ids:
                    issues.append(Issue("word/numbering.xml", "id-unique", f"Duplicate abstractNumId=\"{aid}\"", an.sourceline))
                abs_ids.add(aid)
        seen_nums: Set[str] = set()
        for nm in num_root.findall(f"{{{NS_W}}}num"):
            nid = nm.get(f"{{{NS_W}}}numId")
            if nid is not None:
                if nid in seen_nums:
                    issues.append(Issue("word/numbering.xml", "id-unique", f"Duplicate numId=\"{nid}\"", nm.sourceline))
                seen_nums.add(nid)
                valid_num_ids.add(nid)
            an_ref = nm.find(f"{{{NS_W}}}abstractNumId")
            if an_ref is not None:
                ref_val = an_ref.get(f"{{{NS_W}}}val")
                if ref_val not in abs_ids:
                    issues.append(Issue(
                        "word/numbering.xml", "ref-bounds",
                        f"w:num/@numId={nid} references missing abstractNumId=\"{ref_val}\"",
                        an_ref.sourceline,
                    ))

    # document.xml: bookmarkStart id uniqueness & numId references
    doc_root = parts_xml.get("word/document.xml")
    if doc_root is not None:
        bm_ids: Set[str] = set()
        for bm in doc_root.iter(f"{{{NS_W}}}bookmarkStart"):
            bid = bm.get(f"{{{NS_W}}}id")
            if bid is not None:
                if bid in bm_ids:
                    issues.append(Issue("word/document.xml", "id-unique", f"Duplicate bookmarkStart w:id=\"{bid}\"", bm.sourceline))
                bm_ids.add(bid)
        if num_root is not None:
            for nid_el in doc_root.iter(f"{{{NS_W}}}numId"):
                val = nid_el.get(f"{{{NS_W}}}val")
                if val is not None and val not in valid_num_ids:
                    issues.append(Issue(
                        "word/document.xml", "ref-bounds",
                        f"w:numId w:val=\"{val}\" not defined in word/numbering.xml",
                        nid_el.sourceline,
                    ))


    # Check w:tc and w:txbxContent block invariants across all WordprocessingML parts
    # (ECMA-376 Part 1 §17.4.66 requires every <w:tc> to end with a <w:p> and <w:txbxContent> to have a <w:p>).
    for part_name, root in parts_xml.items():
        if qname_parts(root.tag)[0] != NS_W:
            continue
        for tc in root.iter(f"{{{NS_W}}}tc"):
            non_pr = [
                ch for ch in tc
                if isinstance(ch.tag, str) and qname_parts(ch.tag)[1] != "tcPr"
            ]
            has_p = any(ch.tag == f"{{{NS_W}}}p" for ch in non_pr)
            if not has_p:
                issues.append(Issue(
                    part_name, "docx-tc",
                    "Table cell <w:tc> has no <w:p> paragraph (Word treats empty <w:tc> as corrupt)",
                    tc.sourceline,
                ))
            elif non_pr and non_pr[-1].tag != f"{{{NS_W}}}p":
                issues.append(Issue(
                    part_name, "docx-tc",
                    f"Table cell <w:tc> must end with <w:p>, found <{qname_parts(non_pr[-1].tag)[1]}>",
                    tc.sourceline,
                ))
        for txbx in root.iter(f"{{{NS_W}}}txbxContent"):
            if txbx.find(f"{{{NS_W}}}p") is None and txbx.find(f"{{{NS_W}}}tbl") is None:
                issues.append(Issue(
                    part_name, "docx-txbx",
                    "<w:txbxContent> has no <w:p> paragraph",
                    txbx.sourceline,
                ))


def extract_sheet_refs_from_formula(formula: str) -> List[str]:
    """Extracts local sheet names referenced in an Excel definedName formula."""
    refs: List[str] = []
    # Strip string literals first
    cleaned = re.sub(r'"(?:""|[^"])*"', '""', formula)
    # Quoted sheet names: 'Sheet Name'! (ignoring external '[book.xlsx]Sheet'!)
    for m in re.finditer(r"'((?:''|[^'])+)'!", cleaned):
        name = m.group(1).replace("''", "'")
        if name.startswith("["):
            continue
        # Handle 3D sheet ranges 'Sheet1:Sheet3'!
        if ":" in name:
            refs.extend(name.split(":", 1))
        else:
            refs.append(name)
    # Remove quoted sheet refs before matching unquoted ones
    cleaned = re.sub(r"'(?:''|[^'])+'!", "", cleaned)
    for m in re.finditer(r"(?<![A-Za-z0-9_.\]])([A-Za-z_\u0080-\uffff][A-Za-z0-9_.\u0080-\uffff]*)!", cleaned):
        refs.append(m.group(1))
    return refs


def check_xlsx_semantics(
    parts_xml: Dict[str, ET._Element],
    rels_by_owner: Dict[str, List[Tuple[str, str, str, str]]],
    issues: List[Issue],
) -> None:
    wb_root = parts_xml.get("xl/workbook.xml")
    if wb_root is None:
        return

    # Sheets: unique sheetId >= 1, unique name <= 31 chars
    sheet_names: List[str] = []
    sheet_names_lower: Set[str] = set()
    sheet_ids: Set[int] = set()
    sheet_id_to_part: Dict[int, str] = {}
    wb_rels = {rid: target for rid, _t, target, _m in rels_by_owner.get("xl/workbook.xml", [])}

    for sh in wb_root.findall(f"{{{NS_S}}}sheets/{{{NS_S}}}sheet"):
        name = sh.get("name", "")
        sid_raw = sh.get("sheetId", "")
        rid = sh.get(f"{{{NS_R}}}id", "")
        if not name or len(name) > 31 or re.search(r"[:\\/?*\[\]]", name):
            issues.append(Issue("xl/workbook.xml", "xlsx-sheet", f"Invalid sheet name: {name!r}", sh.sourceline))
        if name.lower() in sheet_names_lower:
            issues.append(Issue("xl/workbook.xml", "xlsx-sheet", f"Duplicate sheet name (case-insensitive): {name!r}", sh.sourceline))
        sheet_names.append(name)
        sheet_names_lower.add(name.lower())
        try:
            sid = int(sid_raw)
            if sid < 1 or sid in sheet_ids:
                issues.append(Issue("xl/workbook.xml", "id-unique", f"Invalid or duplicate sheetId={sid_raw}", sh.sourceline))
            sheet_ids.add(sid)
            if rid in wb_rels:
                sheet_id_to_part[sid] = resolve_rel_target("xl/workbook.xml", wb_rels[rid])
        except ValueError:
            issues.append(Issue("xl/workbook.xml", "id-unique", f"Non-integer sheetId={sid_raw!r}", sh.sourceline))

    # definedNames: localSheetId bounds & referenced sheets exist
    for dn in wb_root.findall(f"{{{NS_S}}}definedNames/{{{NS_S}}}definedName"):
        dn_name = dn.get("name", "")
        lsid = dn.get("localSheetId")
        if lsid is not None:
            try:
                idx = int(lsid)
                if idx < 0 or idx >= len(sheet_names):
                    issues.append(Issue(
                        "xl/workbook.xml", "defined-name",
                        f"definedName {dn_name!r} localSheetId={idx} out of range (0..{len(sheet_names)-1})",
                        dn.sourceline,
                    ))
            except ValueError:
                issues.append(Issue("xl/workbook.xml", "defined-name", f"Non-integer localSheetId={lsid!r}", dn.sourceline))
        text = (dn.text or "").strip()
        if text:
            for ref_sheet in extract_sheet_refs_from_formula(text):
                if ref_sheet.lower() not in sheet_names_lower:
                    issues.append(Issue(
                        "xl/workbook.xml", "defined-name",
                        f"definedName {dn_name!r} references non-existent sheet {ref_sheet!r} in formula {text!r}",
                        dn.sourceline,
                    ))

    # sharedStrings.xml
    sst_root = parts_xml.get("xl/sharedStrings.xml")
    si_count = 0
    if sst_root is not None:
        si_elems = sst_root.findall(f"{{{NS_S}}}si")
        si_count = len(si_elems)
        uc = sst_root.get("uniqueCount")
        if uc is not None:
            try:
                if int(uc) != si_count:
                    issues.append(Issue(
                        "xl/sharedStrings.xml", "shared-strings",
                        f"sst/@uniqueCount={uc} does not match actual <si> count ({si_count})",
                        sst_root.sourceline,
                    ))
            except ValueError:
                issues.append(Issue("xl/sharedStrings.xml", "shared-strings", f"Invalid uniqueCount={uc!r}", sst_root.sourceline))

    # styles.xml bounds
    styles_root = parts_xml.get("xl/styles.xml")
    cell_xf_count = 0
    if styles_root is not None:
        def count_children(tag_name: str, child_name: str) -> Tuple[int, Optional[ET._Element]]:
            parent = styles_root.find(f"{{{NS_S}}}{tag_name}")
            if parent is None:
                return 0, None
            children = parent.findall(f"{{{NS_S}}}{child_name}")
            declared = parent.get("count")
            if declared is not None:
                try:
                    if int(declared) != len(children):
                        issues.append(Issue(
                            "xl/styles.xml", "styles-count",
                            f"<{tag_name} count=\"{declared}\"> disagrees with actual <{child_name}> count ({len(children)})",
                            parent.sourceline,
                        ))
                except ValueError:
                    pass
            return len(children), parent

        num_fmts_cnt, num_fmts_el = count_children("numFmts", "numFmt")
        fonts_cnt, _ = count_children("fonts", "font")
        fills_cnt, _ = count_children("fills", "fill")
        borders_cnt, _ = count_children("borders", "border")
        cs_xfs_cnt, cs_xfs_el = count_children("cellStyleXfs", "xf")
        cell_xf_count, cell_xfs_el = count_children("cellXfs", "xf")
        count_children("cellStyles", "cellStyle")
        count_children("dxfs", "dxf")

        custom_fmt_ids: Set[int] = set()
        if num_fmts_el is not None:
            for nf in num_fmts_el.findall(f"{{{NS_S}}}numFmt"):
                fid_s = nf.get("numFmtId")
                if fid_s and fid_s.isdigit():
                    custom_fmt_ids.add(int(fid_s))

        def check_xf_list(container: Optional[ET._Element], label: str, check_xfid: bool) -> None:
            if container is None:
                return
            for i, xf in enumerate(container.findall(f"{{{NS_S}}}xf")):
                for attr, limit in (
                    ("fontId", fonts_cnt),
                    ("fillId", fills_cnt),
                    ("borderId", borders_cnt),
                ):
                    v = xf.get(attr)
                    if v is not None:
                        try:
                            n = int(v)
                            if n < 0 or n >= limit:
                                issues.append(Issue(
                                    "xl/styles.xml", "styles-bounds",
                                    f"{label}[{i}] {attr}={n} out of bounds (0..{limit-1})",
                                    xf.sourceline,
                                ))
                        except ValueError:
                            pass
                if check_xfid:
                    v = xf.get("xfId")
                    if v is not None:
                        try:
                            n = int(v)
                            if cs_xfs_cnt == 0 or n < 0 or n >= cs_xfs_cnt:
                                issues.append(Issue(
                                    "xl/styles.xml", "styles-bounds",
                                    f"{label}[{i}] xfId={n} out of bounds (cellStyleXfs count={cs_xfs_cnt})",
                                    xf.sourceline,
                                ))
                        except ValueError:
                            pass
                nfv = xf.get("numFmtId")
                if nfv is not None and nfv.isdigit():
                    nf_id = int(nfv)
                    if nf_id >= 164 and nf_id not in custom_fmt_ids:
                        issues.append(Issue(
                            "xl/styles.xml", "styles-bounds",
                            f"{label}[{i}] references undefined custom numFmtId={nf_id}",
                            xf.sourceline,
                        ))

        check_xf_list(cs_xfs_el, "cellStyleXfs", False)
        check_xf_list(cell_xfs_el, "cellXfs", True)

    # Worksheets: shared string index bounds, style index bounds, mergeCells count, formula cells
    formula_cells_by_part: Dict[str, Set[str]] = {}
    for part_name, root in parts_xml.items():
        if root.tag != f"{{{NS_S}}}worksheet":
            continue
        fcells: Set[str] = set()
        formula_cells_by_part[part_name] = fcells

        mc_el = root.find(f"{{{NS_S}}}mergeCells")
        if mc_el is not None:
            mcs = mc_el.findall(f"{{{NS_S}}}mergeCell")
            decl = mc_el.get("count")
            if decl is not None and decl.isdigit() and int(decl) != len(mcs):
                issues.append(Issue(
                    part_name, "xlsx-count",
                    f"<mergeCells count=\"{decl}\"> disagrees with actual count ({len(mcs)})",
                    mc_el.sourceline,
                ))

        for col_el in root.findall(f"{{{NS_S}}}cols/{{{NS_S}}}col"):
            sv = col_el.get("style")
            if sv is not None and styles_root is not None:
                try:
                    si = int(sv)
                    if si < 0 or si >= cell_xf_count:
                        issues.append(Issue(part_name, "styles-bounds", f"<col style=\"{si}\"> out of bounds (0..{cell_xf_count-1})", col_el.sourceline))
                except ValueError:
                    pass

        sd = root.find(f"{{{NS_S}}}sheetData")
        if sd is not None:
            for row_el in sd.findall(f"{{{NS_S}}}row"):
                rsv = row_el.get("s")
                if rsv is not None and styles_root is not None:
                    try:
                        si = int(rsv)
                        if si < 0 or si >= cell_xf_count:
                            issues.append(Issue(part_name, "styles-bounds", f"<row s=\"{si}\"> out of bounds (0..{cell_xf_count-1})", row_el.sourceline))
                    except ValueError:
                        pass
                for c_el in row_el.findall(f"{{{NS_S}}}c"):
                    ref = c_el.get("r", "")
                    csv = c_el.get("s")
                    if csv is not None and styles_root is not None:
                        try:
                            si = int(csv)
                            if si < 0 or si >= cell_xf_count:
                                issues.append(Issue(part_name, "styles-bounds", f"Cell {ref} s=\"{si}\" out of bounds (0..{cell_xf_count-1})", c_el.sourceline))
                        except ValueError:
                            pass
                    if c_el.find(f"{{{NS_S}}}f") is not None and ref:
                        fcells.add(ref.upper())
                    if c_el.get("t") == "s":
                        v_el = c_el.find(f"{{{NS_S}}}v")
                        if v_el is None or v_el.text is None:
                            issues.append(Issue(part_name, "shared-strings", f"Cell {ref} t=\"s\" has missing <v>", c_el.sourceline))
                        else:
                            try:
                                idx = int(v_el.text.strip())
                                if idx < 0 or idx >= si_count:
                                    issues.append(Issue(
                                        part_name, "shared-strings",
                                        f"Cell {ref} shared string index {idx} out of bounds (0..{si_count-1})",
                                        c_el.sourceline,
                                    ))
                            except ValueError:
                                issues.append(Issue(part_name, "shared-strings", f"Cell {ref} non-integer shared string index {v_el.text!r}", c_el.sourceline))

    # calcChain.xml: every entry references a valid sheetId and a formula cell
    cc_root = parts_xml.get("xl/calcChain.xml")
    if cc_root is not None:
        current_sid: Optional[int] = None
        for c_el in cc_root.findall(f"{{{NS_S}}}c"):
            i_attr = c_el.get("i")
            if i_attr is not None:
                try:
                    current_sid = int(i_attr)
                except ValueError:
                    issues.append(Issue("xl/calcChain.xml", "calc-chain", f"Invalid sheet id i={i_attr!r}", c_el.sourceline))
                    continue
            if current_sid is None or current_sid not in sheet_id_to_part:
                issues.append(Issue("xl/calcChain.xml", "calc-chain", f"calcChain entry references unknown sheetId={current_sid}", c_el.sourceline))
                continue
            r_attr = (c_el.get("r") or "").upper()
            part = sheet_id_to_part[current_sid]
            if part in formula_cells_by_part and r_attr not in formula_cells_by_part[part]:
                issues.append(Issue("xl/calcChain.xml", "calc-chain", f"calcChain entry {part}!{r_attr} has no <f> formula in worksheet", c_el.sourceline))


def check_pptx_semantics(
    parts_xml: Dict[str, ET._Element],
    rels_by_owner: Dict[str, List[Tuple[str, str, str, str]]],
    issues: List[Issue],
) -> None:
    pres_root = parts_xml.get("ppt/presentation.xml")
    if pres_root is None:
        return

    # sldId >= 256 and unique (<= 2147483647)
    seen_sld_ids: Set[int] = set()
    for el in pres_root.findall(f"{{{NS_P}}}sldIdLst/{{{NS_P}}}sldId"):
        raw = el.get("id", "")
        try:
            v = int(raw)
            if v < 256 or v > 2147483647:
                issues.append(Issue("ppt/presentation.xml", "pptx-id", f"p:sldId/@id={v} out of range [256, 2147483647]", el.sourceline))
            if v in seen_sld_ids:
                issues.append(Issue("ppt/presentation.xml", "id-unique", f"Duplicate p:sldId/@id={v}", el.sourceline))
            seen_sld_ids.add(v)
        except ValueError:
            issues.append(Issue("ppt/presentation.xml", "pptx-id", f"Invalid p:sldId/@id={raw!r}", el.sourceline))

    # sldMasterId unique & >= 2147483648
    seen_master_ids: Set[int] = set()
    for el in pres_root.findall(f"{{{NS_P}}}sldMasterIdLst/{{{NS_P}}}sldMasterId"):
        raw = el.get("id")
        if raw is not None:
            try:
                v = int(raw)
                if v < 2147483648:
                    issues.append(Issue("ppt/presentation.xml", "pptx-id", f"p:sldMasterId/@id={v} < 2147483648", el.sourceline))
                if v in seen_master_ids:
                    issues.append(Issue("ppt/presentation.xml", "id-unique", f"Duplicate p:sldMasterId/@id={v}", el.sourceline))
                seen_master_ids.add(v)
            except ValueError:
                issues.append(Issue("ppt/presentation.xml", "pptx-id", f"Invalid p:sldMasterId/@id={raw!r}", el.sourceline))

    # sldLayoutId unique across all slideMasters & >= 2147483648
    seen_layout_ids: Dict[int, str] = {}
    master_themes: Dict[str, str] = {}
    for part_name, root in parts_xml.items():
        if root.tag == f"{{{NS_P}}}sldMaster":
            for el in root.findall(f"{{{NS_P}}}sldLayoutIdLst/{{{NS_P}}}sldLayoutId"):
                raw = el.get("id", "")
                try:
                    v = int(raw)
                    if v < 2147483648:
                        issues.append(Issue(part_name, "pptx-id", f"p:sldLayoutId/@id={v} < 2147483648", el.sourceline))
                    if v in seen_layout_ids:
                        issues.append(Issue(part_name, "id-unique", f"Duplicate p:sldLayoutId/@id={v} (also in {seen_layout_ids[v]})", el.sourceline))
                    else:
                        seen_layout_ids[v] = part_name
                except ValueError:
                    issues.append(Issue(part_name, "pptx-id", f"Invalid p:sldLayoutId/@id={raw!r}", el.sourceline))
        if root.tag in (f"{{{NS_P}}}sldMaster", f"{{{NS_P}}}notesMaster", f"{{{NS_P}}}handoutMaster"):
            for _rid, rtype, target, tmode in rels_by_owner.get(part_name, []):
                if tmode != "External" and rtype.lower().endswith("/theme"):
                    resolved = resolve_rel_target(part_name, target)
                    if resolved in master_themes:
                        issues.append(Issue(
                            part_name, "pptx-master-theme",
                            f"Master {part_name} shares theme {resolved} with {master_themes[resolved]}",
                        ))
                    else:
                        master_themes[resolved] = part_name

    # notesSlide back-links & uniqueness
    notes_claimed: Dict[str, str] = {}
    for part_name, root in parts_xml.items():
        if root.tag != f"{{{NS_P}}}sld":
            continue
        for _rid, rtype, target, tmode in rels_by_owner.get(part_name, []):
            if tmode != "External" and rtype.lower().endswith("/notesslide"):
                npath = resolve_rel_target(part_name, target)
                if npath in notes_claimed:
                    issues.append(Issue(
                        part_name, "pptx-notes",
                        f"Slide {part_name} shares notesSlide {npath} with {notes_claimed[npath]}",
                    ))
                else:
                    notes_claimed[npath] = part_name
                # Verify notesSlide points back to this slide
                back_slides = [
                    resolve_rel_target(npath, t)
                    for _i, rt, t, tm in rels_by_owner.get(npath, [])
                    if tm != "External" and rt.lower().endswith("/slide")
                ]
                if back_slides and part_name not in back_slides:
                    issues.append(Issue(
                        npath, "pptx-notes",
                        f"notesSlide {npath} points back to {back_slides}, not {part_name}",
                    ))


def check_chart_semantics(part_name: str, root: ET._Element, issues: List[Issue]) -> None:
    if root.tag != f"{{{NS_C}}}chartSpace":
        return
    plot_area = root.find(f"{{{NS_C}}}chart/{{{NS_C}}}plotArea")
    if plot_area is None:
        return
    defined_axes: Dict[str, str] = {}
    for ax_tag in ("catAx", "valAx", "dateAx", "serAx"):
        for ax in plot_area.findall(f"{{{NS_C}}}{ax_tag}"):
            ax_id_el = ax.find(f"{{{NS_C}}}axId")
            if ax_id_el is not None and ax_id_el.get("val"):
                defined_axes[ax_id_el.get("val")] = ax_tag
    for ax_tag in ("catAx", "valAx", "dateAx", "serAx"):
        for ax in plot_area.findall(f"{{{NS_C}}}{ax_tag}"):
            cross = ax.find(f"{{{NS_C}}}crossAx")
            if cross is not None and cross.get("val") and cross.get("val") not in defined_axes:
                issues.append(Issue(
                    part_name, "chart-axis",
                    f"<{ax_tag}> crossAx val=\"{cross.get('val')}\" not found in defined axes {sorted(defined_axes)}",
                    cross.sourceline,
                ))
    # Verify chart series axId refs exist
    for child in plot_area:
        if not isinstance(child.tag, str):
            continue
        _, local = qname_parts(child.tag)
        if local.endswith("Chart"):
            for ax_ref in child.findall(f"{{{NS_C}}}axId"):
                val = ax_ref.get("val")
                if val and val not in defined_axes:
                    issues.append(Issue(
                        part_name, "chart-axis",
                        f"<{local}> references axId val=\"{val}\" not defined in plotArea",
                        ax_ref.sourceline,
                    ))


def validate_ooxml_bytes(
    data: bytes,
    label: str,
    registry: SchemaRegistry,
) -> FileReport:
    report = FileReport(path=label)
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except Exception as exc:
        report.issues.append(Issue(label, "zip", f"Failed to open ZIP: {exc}"))
        return report

    with zf:
        entries = [normalize_zip_path(n) for n in zf.namelist() if not n.endswith("/")]
        entry_set = set(entries)
        entry_lower = {e.lower(): e for e in entries}

        # Read raw bytes map (detect duplicate ZIP entries too)
        raw_map: Dict[str, bytes] = {}
        seen_names: Set[str] = set()
        for info in zf.infolist():
            if info.is_dir():
                continue
            norm = normalize_zip_path(info.filename)
            if norm in seen_names:
                report.issues.append(Issue(norm, "zip", f"Duplicate ZIP entry: {norm}"))
            seen_names.add(norm)
            raw_map[norm] = zf.read(info.filename)

        # 1. [Content_Types].xml check
        if "[Content_Types].xml" not in raw_map:
            report.issues.append(Issue("[Content_Types].xml", "content-types", "Missing [Content_Types].xml"))
        else:
            try:
                ct_root = ET.fromstring(raw_map["[Content_Types].xml"])
                defaults: Set[str] = set()
                overrides: Set[str] = set()
                for el in ct_root:
                    if not isinstance(el.tag, str):
                        continue
                    _, local = qname_parts(el.tag)
                    if local == "Default":
                        ext = (el.get("Extension") or "").lower()
                        if ext in defaults:
                            report.issues.append(Issue("[Content_Types].xml", "content-types", f"Duplicate Default Extension=\"{ext}\"", el.sourceline))
                        defaults.add(ext)
                    elif local == "Override":
                        pn = el.get("PartName") or ""
                        if not pn.startswith("/"):
                            report.issues.append(Issue("[Content_Types].xml", "content-types", f"Override PartName must start with '/': {pn!r}", el.sourceline))
                        norm_pn = normalize_zip_path(pn)
                        if norm_pn.lower() in overrides:
                            report.issues.append(Issue("[Content_Types].xml", "content-types", f"Duplicate Override PartName=\"{pn}\"", el.sourceline))
                        overrides.add(norm_pn.lower())
                        if norm_pn not in entry_set:
                            if norm_pn.lower() in entry_lower:
                                report.issues.append(Issue("[Content_Types].xml", "content-types", f"Override PartName case mismatch: {pn!r} vs ZIP {entry_lower[norm_pn.lower()]!r}", el.sourceline))
                            else:
                                report.issues.append(Issue("[Content_Types].xml", "content-types", f"Override PartName points to missing part: {pn!r}", el.sourceline))
                for entry in entries:
                    if entry == "[Content_Types].xml":
                        continue
                    base = posixpath.basename(entry)
                    ext = base.rsplit(".", 1)[1].lower() if "." in base else ""
                    if entry.lower() not in overrides and ext not in defaults:
                        report.issues.append(Issue("[Content_Types].xml", "content-types", f"Part {entry!r} has neither Override nor Default content type for .{ext}"))
            except Exception as exc:
                report.issues.append(Issue("[Content_Types].xml", "xml", f"XML parse error: {exc}"))

        # 2. Parse all XML & .rels parts, validate XSD, collect rels
        parts_xml: Dict[str, ET._Element] = {}
        rels_by_owner: Dict[str, List[Tuple[str, str, str, str]]] = {}

        for entry in sorted(entries):
            if not (entry.endswith(".xml") or entry.endswith(".rels")):
                # Recursively validate embedded Office packages (e.g. ppt/embeddings/*.xlsx)
                if entry.lower().endswith((".xlsx", ".docx", ".pptx")):
                    sub_report = validate_ooxml_bytes(raw_map[entry], f"{label}!{entry}", registry)
                    report.parts_checked += sub_report.parts_checked
                    report.xsd_validated += sub_report.xsd_validated
                    report.ms_ext_validated += sub_report.ms_ext_validated
                    report.skipped_ext_parts.extend(sub_report.skipped_ext_parts)
                    for iss in sub_report.issues:
                        report.issues.append(Issue(f"{entry}!{iss.part}", iss.category, iss.message, iss.line, iss.severity))
                continue

            report.parts_checked += 1
            try:
                raw_root = ET.fromstring(raw_map[entry])
            except Exception as exc:
                report.issues.append(Issue(entry, "xml", f"Malformed XML: {exc}"))
                continue

            root_ns, root_local = qname_parts(raw_root.tag)
            schema, is_ext = registry.schema_for_namespace(root_ns)

            if schema is None:
                if is_ext:
                    report.skipped_ext_parts.append(f"{entry} ({root_ns}:{root_local})")
                else:
                    err = registry._load_errors.get(f"core:{root_ns}", "schema missing")
                    report.issues.append(Issue(entry, "xsd-load", f"No XSD compiled for {root_ns}: {err}"))
                mce_root = preprocess_mce(raw_root, CORE_UNDERSTOOD_NS, strip_unknown_ignorable=False)
            else:
                if is_ext:
                    mce_root = preprocess_mce(raw_root, CORE_UNDERSTOOD_NS | {root_ns}, strip_unknown_ignorable=True)
                    report.ms_ext_validated += 1
                else:
                    mce_root = preprocess_mce(raw_root, CORE_UNDERSTOOD_NS, strip_unknown_ignorable=True)
                    report.xsd_validated += 1
                xsd_target = mce_root
                # Known ISO/IEC 29500 sml.xsd erratum: CT_Rst/t is typed as ST_Xstring without declaring xml:space,
                # whereas Part 1 §18.4.12 & MS-OI29500 require xml:space="preserve" on <t> for leading/trailing whitespace.
                if root_ns == NS_S:
                    has_preserve = any(
                        t_el.get(f"{{{NS_XML}}}space") == "preserve"
                        for t_el in mce_root.iter(f"{{{NS_S}}}t")
                    )
                    if has_preserve:
                        xsd_target = copy.deepcopy(mce_root)
                        for t_el in xsd_target.iter(f"{{{NS_S}}}t"):
                            if t_el.get(f"{{{NS_XML}}}space") == "preserve":
                                del t_el.attrib[f"{{{NS_XML}}}space"]
                if not schema.validate(xsd_target):
                    for err in schema.error_log:
                        report.issues.append(Issue(entry, "xsd", err.message, err.line))

            parts_xml[entry] = mce_root

            if entry.endswith(".rels"):
                owner = owner_part_for_rels(entry)
                if owner is None:
                    report.issues.append(Issue(entry, "rels", f"Unexpected .rels path: {entry}"))
                    continue
                if owner != "" and owner not in entry_set:
                    report.issues.append(Issue(entry, "rels", f"Orphan .rels file for missing owner part {owner!r}"))
                rels = parse_rels(raw_map[entry])
                rels_by_owner[owner] = rels
                seen_rids: Set[str] = set()
                for rid, rtype, target, tmode in rels:
                    if not rid:
                        report.issues.append(Issue(entry, "rels", "Relationship missing Id"))
                    elif rid in seen_rids:
                        report.issues.append(Issue(entry, "rels", f"Duplicate Relationship Id={rid!r}"))
                    seen_rids.add(rid)
                    if tmode != "External":
                        resolved = resolve_rel_target(owner, target)
                        if resolved not in entry_set:
                            if resolved.lower() in entry_lower:
                                report.issues.append(Issue(entry, "rels", f"Relationship {rid} target case mismatch: {target!r} -> {resolved!r} vs ZIP {entry_lower[resolved.lower()]!r}"))
                            else:
                                report.issues.append(Issue(entry, "rels", f"Relationship {rid} ({rtype.rsplit('/', 1)[-1]}) points to missing target: {target!r} (resolved {resolved!r})"))
            else:
                check_unique_cnvpr_ids(entry, mce_root, report.issues)
                check_chart_semantics(entry, mce_root, report.issues)

        # 3. Relationship reference integrity, type matching & unused explicit rIds
        for part_name, root in parts_xml.items():
            if part_name.endswith(".rels") or part_name == "[Content_Types].xml":
                continue
            part_rels = rels_by_owner.get(part_name, [])
            rel_map = {rid: (rtype, target, tmode) for rid, rtype, target, tmode in part_rels}
            referenced_rids: Set[str] = set()

            for el in root.iter():
                if not isinstance(el.tag, str):
                    continue
                for attr_name, val in el.attrib.items():
                    if attr_name not in REL_ATTRS:
                        continue
                    referenced_rids.add(val)
                    if val not in rel_map:
                        report.issues.append(Issue(
                            part_name, "rels-ref",
                            f"Element <{qname_parts(el.tag)[1]}> attribute {qname_parts(attr_name)[1]}=\"{val}\" not found in {rels_path_for(part_name)}",
                            el.sourceline,
                        ))
                        continue
                    rtype, _target, _tmode = rel_map[val]
                    expected = EXPECTED_REL_TYPE.get((el.tag, attr_name))
                    if expected is not None:
                        rtype_low = rtype.lower()
                        if not any(rtype_low.endswith(sfx) for sfx in expected):
                            report.issues.append(Issue(
                                part_name, "rels-type",
                                f"Element <{qname_parts(el.tag)[1]}> {qname_parts(attr_name)[1]}=\"{val}\" points to rel type {rtype!r}, expected suffix in {sorted(expected)}",
                                el.sourceline,
                            ))

            # Check unused explicit-reference relationships in part's .rels
            for rid, rtype, target, _tmode in part_rels:
                if rid in referenced_rids:
                    continue
                rtype_low = rtype.lower()
                # Check if this relationship type is normally implicit
                is_implicit = any(rtype_low.endswith(sfx) for sfx in IMPLICIT_REL_SUFFIXES)
                # Special cases: slideMaster -> slideLayout IS explicit via p:sldLayoutIdLst;
                # presentation -> slide/slideMaster/notesMaster IS explicit via sldIdLst/sldMasterIdLst/notesMasterIdLst;
                # workbook -> worksheet IS explicit via sheets/sheet;
                # worksheet -> drawing/table IS explicit via drawing/tablePart;
                # document -> header/footer/image/hyperlink IS explicit.
                if part_name == "ppt/presentation.xml" and any(rtype_low.endswith(s) for s in ("/slide", "/slidemaster", "/notesmaster", "/handoutmaster")):
                    is_implicit = False
                elif root.tag == f"{{{NS_P}}}notes" and rtype_low.endswith("/slide"):
                    is_implicit = True
                elif root.tag == f"{{{NS_P}}}sldMaster" and rtype_low.endswith("/slidelayout"):
                    is_implicit = False
                elif part_name == "xl/workbook.xml" and rtype_low.endswith("/worksheet"):
                    is_implicit = False
                elif root.tag == f"{{{NS_S}}}worksheet" and any(rtype_low.endswith(s) for s in ("/drawing", "/table", "/hyperlink")):
                    is_implicit = False
                if not is_implicit:
                    report.issues.append(Issue(
                        rels_path_for(part_name), "rels-unused",
                        f"Relationship {rid} ({rtype.rsplit('/', 1)[-1]} -> {target}) is not referenced by {part_name}",
                    ))

        # 4. Format-specific semantic checks
        check_docx_semantics(parts_xml, report.issues)
        check_xlsx_semantics(parts_xml, rels_by_owner, report.issues)
        check_pptx_semantics(parts_xml, rels_by_owner, report.issues)

    return report


def main() -> int:
    ap = argparse.ArgumentParser(description="Validate OOXML (.docx/.xlsx/.pptx) files against ECMA-376 Transitional XSDs.")
    ap.add_argument("--xsd-dir", default=os.environ.get("OOXML_XSD_DIR", ""), help="Directory containing ECMA-376 Transitional & OPC XSDs")
    ap.add_argument("--json", action="store_true", help="Output structured JSON summary")
    ap.add_argument("files", nargs="+", help="OOXML files or directories to validate")
    args = ap.parse_args()

    if not args.xsd_dir or not os.path.isdir(args.xsd_dir):
        print(f"ERROR: --xsd-dir (or OOXML_XSD_DIR) is missing or not a directory: {args.xsd_dir!r}", file=sys.stderr)
        return 2

    targets: List[str] = []
    for f in args.files:
        if os.path.isdir(f):
            for root_d, _dirs, fnames in os.walk(f):
                for fn in sorted(fnames):
                    if fn.lower().endswith((".docx", ".xlsx", ".pptx")):
                        targets.append(os.path.join(root_d, fn))
        else:
            targets.append(f)

    registry = SchemaRegistry(args.xsd_dir)
    reports: List[FileReport] = []
    total_errors = 0

    for path in targets:
        with open(path, "rb") as fh:
            data = fh.read()
        rep = validate_ooxml_bytes(data, path, registry)
        reports.append(rep)
        errs = [i for i in rep.issues if i.severity == "error"]
        total_errors += len(errs)

    if args.json:
        payload = {
            "files": len(reports),
            "total_parts": sum(r.parts_checked for r in reports),
            "total_xsd_validated": sum(r.xsd_validated for r in reports),
            "total_ms_ext_validated": sum(r.ms_ext_validated for r in reports),
            "total_errors": total_errors,
            "reports": [
                {
                    "path": r.path,
                    "parts_checked": r.parts_checked,
                    "xsd_validated": r.xsd_validated,
                    "ms_ext_validated": r.ms_ext_validated,
                    "skipped_ext_parts": r.skipped_ext_parts,
                    "issues": [
                        {"part": i.part, "category": i.category, "line": i.line, "message": i.message, "severity": i.severity}
                        for i in r.issues
                    ],
                }
                for r in reports
            ],
        }
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        for r in reports:
            errs = [i for i in r.issues if i.severity == "error"]
            status = "PASS" if not errs else f"FAIL ({len(errs)} errors)"
            print(f"[{status}] {r.path}  (parts={r.parts_checked}, xsd={r.xsd_validated}, ms_ext={r.ms_ext_validated}, skipped_ext={len(r.skipped_ext_parts)})")
            if r.skipped_ext_parts:
                print(f"  skipped ext parts: {', '.join(r.skipped_ext_parts)}")
            for i in errs:
                loc = f":{i.line}" if i.line else ""
                print(f"  [{i.category}] {i.part}{loc}: {i.message}")
        print(
            f"\nSummary: files={len(reports)} parts={sum(r.parts_checked for r in reports)} "
            f"xsd_validated={sum(r.xsd_validated for r in reports)} ms_ext={sum(r.ms_ext_validated for r in reports)} "
            f"errors={total_errors}"
        )

    return 1 if total_errors > 0 else 0


if __name__ == "__main__":
    sys.exit(main())

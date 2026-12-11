#!/usr/bin/env python3
"""Validate a DEXPI (Proteus 4.1.1) XML file against the Proteus PID Schema."""
import sys
from lxml import etree

# libxml2 rejects the official release candidate's non-deterministic
# InformationFlow extension; the patched copy only removes the duplicated
# Symbol particle (already reachable via the PlantItem base choice).
SCHEMA = "proteus-patched.xsd"

schema = etree.XMLSchema(etree.parse(SCHEMA))
doc = etree.parse(sys.argv[1] if len(sys.argv) > 1 else "/tmp/dexpi-test.xml")
if schema.validate(doc):
    print("XSD VALIDATION: PASS")
    sys.exit(0)
print("XSD VALIDATION: FAIL")
for e in schema.error_log:
    print(" -", e.line, e.message)
sys.exit(1)

STDLIB ?= ../stag-stdlib
.DEFAULT_GOAL := check
include $(STDLIB)/libraries.mk

.PHONY: check test native
check: deps
	$(STAG_BUILD) build
	$(STAG_BUILD) fmt -check

test: check
	$(STAG_BUILD) test
	$(STAG_BUILD) test -js
	node --test test/host.mjs

native: check
	$(STAG_BUILD) test -compiled http_test

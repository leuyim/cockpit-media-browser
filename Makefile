.PHONY: install install-system uninstall uninstall-system test packages

VERSION ?= 2.3.4

install:
	./install.sh --user

install-system:
	./install.sh --system

uninstall:
	./install.sh --uninstall --user

uninstall-system:
	./install.sh --uninstall --system

test:
	python3 tests/test_suite.py

packages:
	./packaging/build-packages.sh "$(VERSION)"

%{!?pkg_version: %define pkg_version 2.3.3}

Name:           cockpit-media-browser
Version:        %{pkg_version}
Release:        1%{?dist}
Summary:        Standalone media browser, file manager, and smart editor for Cockpit
License:        MIT
URL:            https://github.com/leuyim/cockpit-media-browser
Source0:        cockpit-media-browser-%{version}.tar.gz
BuildArch:      noarch

Requires:       cockpit >= 180
Requires:       python3 >= 3.8
Recommends:     ffmpeg

%description
Zero-CDN, zero-dependency Cockpit plugin developed by Dim Works with
image/video/audio/PDF previews, 50 MiB streaming code editor, recoverable
Trash, 6 languages, and OWASP Top 10 hardening.

%prep
%setup -q -n cockpit-media-browser-%{version}

%install
mkdir -p %{buildroot}/usr/share/cockpit/media-browser/src
install -m 0644 media-browser/manifest.json %{buildroot}/usr/share/cockpit/media-browser/
install -m 0644 media-browser/index.html %{buildroot}/usr/share/cockpit/media-browser/
install -m 0644 media-browser/index.css %{buildroot}/usr/share/cockpit/media-browser/
install -m 0644 media-browser/src/app.js %{buildroot}/usr/share/cockpit/media-browser/src/
install -m 0644 media-browser/src/editor.js %{buildroot}/usr/share/cockpit/media-browser/src/
install -m 0644 media-browser/src/i18n.js %{buildroot}/usr/share/cockpit/media-browser/src/
install -m 0755 media-browser/src/helper.py %{buildroot}/usr/share/cockpit/media-browser/src/

%files
%license LICENSE
%doc README.md README.es.md SECURITY.md
/usr/share/cockpit/media-browser/

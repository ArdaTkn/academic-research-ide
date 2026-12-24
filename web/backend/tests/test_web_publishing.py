from __future__ import annotations

import io
import zipfile
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from app.core.config import WebSettings
from app.db.database import SQLiteDatabase
from app.db.storage import LocalPdfStorage
from app.main import create_app


def _make_mock_publishing_client() -> httpx.Client:
    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)

        # ORCID works sync
        if request.method == "GET" and "pub.orcid.org/v3.0/0000-0002-1825-0097/works" in url:
            return httpx.Response(
                200,
                json={
                    "group": [
                        {
                            "work-summary": [
                                {
                                    "put-code": 12345,
                                    "title": {"title": {"value": "Autonomy in Remote Work"}},
                                    "type": "journal-article",
                                    "publication-date": {"year": {"value": "2024"}},
                                    "journal-title": {"value": "Journal of Applied Psych"},
                                    "external-ids": {
                                        "external-id": [
                                            {
                                                "external-id-type": "doi",
                                                "external-id-value": "10.1000/test-doi-1",
                                            }
                                        ]
                                    },
                                }
                            ]
                        }
                    ]
                },
            )

        # OpenAlex author + works
        if request.method == "GET" and "api.openalex.org/authors/https://orcid.org/" in url:
            return httpx.Response(
                200,
                json={
                    "id": "https://openalex.org/A12345",
                    "display_name": "Ada Lovelace",
                    "last_known_institutions": [{"display_name": "METU"}],
                    "works_count": 12,
                    "cited_by_count": 340,
                    "summary_stats": {"h_index": 7},
                },
            )
        if request.method == "GET" and "api.openalex.org/works?" in url and "author.id" in url:
            return httpx.Response(
                200,
                json={
                    "results": [
                        {
                            "id": "https://openalex.org/W999",
                            "title": "Autonomy in Remote Work",
                            "doi": "https://doi.org/10.1000/test-doi-1",
                            "publication_year": 2024,
                            "cited_by_count": 42,
                            "type": "article",
                            "open_access": {"is_oa": True, "oa_url": "https://example.org/oa.pdf"},
                            "primary_location": {
                                "source": {"display_name": "Journal of Applied Psych", "type": "journal"}
                            },
                        }
                    ]
                },
            )

        # Check publication 8 APIs
        if request.method == "GET" and "api.crossref.org/works/" in url:
            return httpx.Response(
                200,
                json={
                    "message": {
                        "title": ["Autonomy in Remote Work"],
                        "type": "journal-article",
                        "container-title": ["Journal of Applied Psych"],
                        "issued": {"date-parts": [[2024, 5]]},
                        "is-referenced-by-count": 40,
                        "URL": "https://doi.org/10.1101/2024.01.01.000001",
                    }
                },
            )
        if request.method == "GET" and "api.openalex.org/works/https://doi.org/" in url:
            return httpx.Response(
                200,
                json={
                    "id": "https://openalex.org/W777",
                    "publication_year": 2024,
                    "cited_by_count": 45,
                    "type": "article",
                    "open_access": {"is_oa": True, "oa_url": "https://example.org/paper.pdf"},
                    "primary_location": {"source": {"type": "journal"}},
                },
            )
        if request.method == "GET" and "api.semanticscholar.org/graph/v1/paper/" in url:
            return httpx.Response(
                200,
                json={
                    "paperId": "s2-abc",
                    "citationCount": 47,
                    "isOpenAccess": True,
                    "openAccessPdf": {"url": "https://s2.example/paper.pdf"},
                    "url": "https://www.semanticscholar.org/paper/s2-abc",
                    "venue": "Journal of Applied Psych",
                },
            )
        if request.method == "GET" and "export.arxiv.org/api/query" in url:
            xml = (
                '<?xml version="1.0" encoding="UTF-8"?>'
                '<feed xmlns="http://www.w3.org/2005/Atom">'
                "<entry><id>http://arxiv.org/abs/2401.12345v1</id><title>Autonomy in Remote Work</title></entry>"
                "</feed>"
            )
            return httpx.Response(200, text=xml, headers={"content-type": "application/atom+xml"})
        if request.method == "GET" and "api.biorxiv.org/details/biorxiv/" in url:
            return httpx.Response(200, json={"collection": [{"doi": "10.1101/2024.01.01.000001"}]})
        if request.method == "GET" and "ebi.ac.uk/europepmc" in url:
            return httpx.Response(
                200,
                json={
                    "resultList": {
                        "result": [{"pmid": "12345678", "pmcid": "PMC987654", "citedByCount": 18}]
                    }
                },
            )
        if request.method == "GET" and "zenodo.org/api/records" in url:
            return httpx.Response(
                200,
                json={"hits": {"hits": [{"id": 555000, "links": {"html": "https://zenodo.org/records/555000"}}]}},
            )
        if request.method == "GET" and "api.unpaywall.org/v2/" in url:
            return httpx.Response(
                200,
                json={
                    "is_oa": True,
                    "oa_status": "gold",
                    "best_oa_location": {"url_for_pdf": "https://example.org/gold.pdf"},
                },
            )

        # Zenodo Sandbox deposit
        if request.method == "POST" and url == "https://sandbox.zenodo.org/api/deposit/depositions":
            assert request.headers.get("Authorization") == "Bearer zen_secret_token_999"
            return httpx.Response(
                201,
                json={
                    "id": 9001,
                    "links": {
                        "bucket": "https://sandbox.zenodo.org/api/files/bucket-9001",
                        "html": "https://sandbox.zenodo.org/uploads/9001",
                    },
                    "metadata": {"prereserve_doi": {"doi": "10.5072/zenodo.9001"}},
                },
            )
        if request.method == "PUT" and "sandbox.zenodo.org/api/files/bucket-9001/" in url:
            return httpx.Response(201, json={"key": "paper.pdf"})
        if request.method == "PUT" and url == "https://sandbox.zenodo.org/api/deposit/depositions/9001":
            return httpx.Response(
                200,
                json={
                    "id": 9001,
                    "doi": None,
                    "metadata": {"prereserve_doi": {"doi": "10.5072/zenodo.9001"}},
                    "links": {"html": "https://sandbox.zenodo.org/uploads/9001"},
                },
            )
        if request.method == "POST" and url == "https://sandbox.zenodo.org/api/deposit/depositions/9001/actions/publish":
            return httpx.Response(
                202,
                json={
                    "id": 9001,
                    "doi": "10.5072/zenodo.9001",
                    "links": {"record_html": "https://sandbox.zenodo.org/records/9001"},
                },
            )

        # OSF deposit
        if request.method == "POST" and url == "https://api.osf.io/v2/nodes/":
            assert request.headers.get("Authorization") == "Bearer osf_secret_123"
            return httpx.Response(
                201,
                json={"data": {"id": "abcde", "links": {"html": "https://osf.io/abcde/"}}},
            )
        if request.method == "GET" and "api.osf.io/v2/nodes/abcde/files/osfstorage/" in url:
            return httpx.Response(
                200,
                json={"links": {"upload": "https://files.osf.io/v1/resources/abcde/providers/osfstorage/"}},
            )
        if request.method == "PUT" and "files.osf.io/v1/resources/abcde/providers/osfstorage/" in url:
            return httpx.Response(201, json={"data": {"id": "file-1"}})

        # ORCID push
        if request.method == "POST" and "api.orcid.org/v3.0/0000-0002-1825-0097/work" in url:
            assert request.headers.get("Authorization") == "Bearer orcid_secret_456"
            return httpx.Response(
                201,
                headers={"Location": "https://api.orcid.org/v3.0/0000-0002-1825-0097/work/777888"},
            )

        return httpx.Response(404, json={"error": f"unmocked {request.method} {url}"})

    return httpx.Client(transport=httpx.MockTransport(handler))


def test_publishing_sync_check_isolation_and_byok_deposits(tmp_path: Path) -> None:
    db = SQLiteDatabase(tmp_path / "pub_test.db")
    storage = LocalPdfStorage(tmp_path / "pdfs")
    mock_http = _make_mock_publishing_client()
    settings = WebSettings(
        app_env="development",
        auth_mode="dev",
        sqlite_path=tmp_path / "pub_test.db",
        local_storage_dir=tmp_path / "pdfs",
    )
    app = create_app(
        settings=settings,
        db=db,
        storage=storage,
        publishing_http_client=mock_http,
    )

    user_a = {"X-Dev-User-Id": "alice"}
    user_b = {"X-Dev-User-Id": "bob"}

    with TestClient(app) as client:
        # Sync Alice's profile
        sync_res = client.post(
            "/api/v1/publishing/sync",
            headers=user_a,
            json={"orcid_id": "https://orcid.org/0000-0002-1825-0097"},
        )
        assert sync_res.status_code == 200, sync_res.text
        sync_data = sync_res.json()
        assert sync_data["profile"]["orcid_id"] == "0000-0002-1825-0097"
        assert sync_data["profile"]["openalex_author_id"] == "A12345"
        assert sync_data["profile"]["h_index"] == 7
        assert sync_data["synced_count"] == 1
        assert sync_data["publications"][0]["platforms"]["orcid"]["found"] is True
        assert sync_data["publications"][0]["platforms"]["openalex"]["found"] is True

        # Check all 8 platforms on a specific DOI
        check_res = client.post(
            "/api/v1/publishing/check",
            headers=user_a,
            json={"doi": "10.1101/2024.01.01.000001", "save_to_tracker": True},
        )
        assert check_res.status_code == 200, check_res.text
        checked = check_res.json()
        for platform_key in (
            "crossref",
            "openalex",
            "semantic_scholar",
            "arxiv",
            "biorxiv",
            "europe_pmc",
            "zenodo",
            "unpaywall",
        ):
            assert checked["platforms"][platform_key]["found"] is True, platform_key
        assert "google_scholar" in checked["external_links"]
        assert "researchgate" in checked["external_links"]
        assert checked["is_open_access"] is True
        assert checked["citation_count"] == 47

        # Zenodo Sandbox Draft + Publish deposit (BYOK header only)
        zen_res = client.post(
            "/api/v1/publishing/deposit/zenodo",
            headers={**user_a, "X-Zenodo-Token": "zen_secret_token_999"},
            data={
                "title": "My Preprint Study",
                "description": "Preprint abstract",
                "authors": "Ada Lovelace, Grace Hopper",
                "keywords": "autonomy, remote work",
                "sandbox": "true",
                "publish_immediately": "true",
            },
            files={"file": ("paper.pdf", b"%PDF-1.4 sample", "application/pdf")},
        )
        assert zen_res.status_code == 200, zen_res.text
        zen_data = zen_res.json()
        assert zen_data["platform"] == "zenodo_sandbox"
        assert zen_data["status"] == "published"
        assert zen_data["doi"] == "10.5072/zenodo.9001"
        assert "zen_secret_token_999" not in zen_res.text

        # OSF deposit
        osf_res = client.post(
            "/api/v1/publishing/deposit/osf",
            headers={**user_a, "X-OSF-Token": "osf_secret_123"},
            data={"title": "OSF Dataset", "description": "Study data", "public": "false"},
            files={"file": ("data.csv", b"a,b\n1,2\n", "text/csv")},
        )
        assert osf_res.status_code == 200, osf_res.text
        assert osf_res.json()["remote_url"] == "https://osf.io/abcde/"
        assert "osf_secret_123" not in osf_res.text

        # ORCID push
        orcid_res = client.post(
            "/api/v1/publishing/deposit/orcid",
            headers={**user_a, "X-ORCID-Token": "orcid_secret_456"},
            json={
                "orcid_id": "0000-0002-1825-0097",
                "title": "My Preprint Study",
                "doi": "10.5072/zenodo.9001",
                "year": 2024,
            },
        )
        assert orcid_res.status_code == 200, orcid_res.text
        assert orcid_res.json()["remote_id"] == "777888"
        assert "orcid_secret_456" not in orcid_res.text

        # Ensure NO token leaked anywhere in SQLite DB
        raw_db_dump = (tmp_path / "pub_test.db").read_bytes()
        assert b"zen_secret_token_999" not in raw_db_dump
        assert b"osf_secret_123" not in raw_db_dump
        assert b"orcid_secret_456" not in raw_db_dump

        # Multi-user isolation: Bob sees nothing from Alice
        bob_overview = client.get("/api/v1/publishing/overview", headers=user_b)
        assert bob_overview.status_code == 200
        assert bob_overview.json()["profile"] is None
        assert bob_overview.json()["publications"] == []
        assert bob_overview.json()["deposits"] == []

        # Submission package ZIP download
        pkg_res = client.post(
            "/api/v1/publishing/package",
            headers=user_a,
            json={
                "target": "arxiv",
                "title": "My arXiv Paper",
                "authors": ["Ada Lovelace"],
                "abstract": "Short abstract",
                "keywords": ["ML", "HCI"],
            },
        )
        assert pkg_res.status_code == 200
        assert pkg_res.headers["content-type"] == "application/zip"
        with zipfile.ZipFile(io.BytesIO(pkg_res.content)) as zf:
            names = set(zf.namelist())
            assert "metadata.json" in names
            assert "SUBMISSION_METADATA.txt" in names
            assert "SUBMISSION_CHECKLIST.md" in names

    mock_http.close()


def test_spa_runtime_config_injection_excludes_secrets(tmp_path: Path) -> None:
    static_dir = tmp_path / "dist"
    assets_dir = static_dir / "assets"
    assets_dir.mkdir(parents=True)
    (static_dir / "index.html").write_text(
        "<!doctype html><html><head><title>App</title></head><body><div id='root'></div></body></html>",
        encoding="utf-8",
    )
    (assets_dir / "app.js").write_text("console.log('ok');", encoding="utf-8")

    settings = WebSettings(
        app_env="development",
        auth_mode="supabase",
        supabase_url="https://demo.supabase.co",
        supabase_anon_key="sb_publishable_demo_public",
        supabase_jwt_secret="TOP_SECRET_JWT_DO_NOT_LEAK",
        supabase_service_role_key="TOP_SECRET_SERVICE_ROLE_DO_NOT_LEAK",
        static_dir=str(static_dir),
        sqlite_path=tmp_path / "spa.db",
        local_storage_dir=tmp_path / "pdfs",
    )
    app = create_app(settings=settings)
    with TestClient(app) as client:
        res = client.get("/some/client/route")
        assert res.status_code == 200
        assert "__WEB_RUNTIME_CONFIG__" in res.text
        assert "sb_publishable_demo_public" in res.text
        assert "https://demo.supabase.co" in res.text
        assert "TOP_SECRET_JWT_DO_NOT_LEAK" not in res.text
        assert "TOP_SECRET_SERVICE_ROLE_DO_NOT_LEAK" not in res.text

        js_res = client.get("/assets/app.js")
        assert js_res.status_code == 200
        assert "console.log('ok');" in js_res.text

        missing_api = client.get("/api/v1/does-not-exist")
        assert missing_api.status_code == 404


def test_publishing_check_rejects_false_positives_and_reports_rate_limit_timeout(tmp_path: Path) -> None:
    def strict_handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "api.crossref.org/works/10.1038" in url:
            return httpx.Response(
                200,
                json={
                    "message": {
                        "title": ["Deep learning"],
                        "type": "journal-article",
                        "container-title": ["Nature"],
                        "issued": {"date-parts": [[2015, 5]]},
                        "is-referenced-by-count": 90000,
                    }
                },
            )
        if "api.crossref.org/works?" in url:
            return httpx.Response(
                200,
                json={
                    "message": {
                        "items": [
                            {"DOI": "10.65215/bogus", "title": ["Unrelated Survey About Attention"]},
                        ]
                    }
                },
            )
        if "api.openalex.org/works/https://doi.org/" in url:
            return httpx.Response(
                200,
                json={
                    "id": "https://openalex.org/W1",
                    "title": "Deep learning",
                    "publication_year": 2015,
                    "cited_by_count": 100000,
                    "type": "article",
                    "open_access": {"is_oa": False},
                    "primary_location": {"source": {"type": "journal", "display_name": "Nature"}},
                },
            )
        if "api.openalex.org/works?" in url:
            return httpx.Response(
                200,
                json={
                    "results": [
                        {
                            "id": "https://openalex.org/W2",
                            "title": "Attention Is All You Need",
                            "publication_year": 2017,
                            "cited_by_count": 130000,
                            "type": "article",
                            "open_access": {"is_oa": True, "oa_url": "https://arxiv.org/pdf/1706.03762"},
                        }
                    ]
                },
            )
        if "api.semanticscholar.org" in url:
            return httpx.Response(429, json={"message": "Too Many Requests"})
        if "export.arxiv.org/api/query" in url:
            if "Deep+learning" in url or "Deep%20learning" in url:
                xml = (
                    '<?xml version="1.0" encoding="UTF-8"?>'
                    '<feed xmlns="http://www.w3.org/2005/Atom">'
                    "<entry><id>http://arxiv.org/abs/1807.07987v2</id>"
                    "<title>Deep learning for medical imaging 2018</title></entry>"
                    "</feed>"
                )
            else:
                xml = (
                    '<?xml version="1.0" encoding="UTF-8"?>'
                    '<feed xmlns="http://www.w3.org/2005/Atom">'
                    "<entry><id>http://arxiv.org/abs/1706.03762v7</id>"
                    "<title>Attention Is All You Need</title></entry>"
                    "</feed>"
                )
            return httpx.Response(200, text=xml, headers={"content-type": "application/atom+xml"})
        if "zenodo.org/api/records" in url:
            raise httpx.ReadTimeout("timed out")
        if "ebi.ac.uk/europepmc" in url:
            return httpx.Response(200, json={"resultList": {"result": []}})
        if "api.unpaywall.org/v2/" in url:
            return httpx.Response(404)
        return httpx.Response(404)

    mock_http = httpx.Client(transport=httpx.MockTransport(strict_handler))
    settings = WebSettings(
        sqlite_path=tmp_path / "strict_pub.db",
        local_storage_dir=tmp_path / "pdfs",
        auth_mode="dev",
    )
    app = create_app(
        settings=settings,
        db=SQLiteDatabase(settings.sqlite_path),
        storage=LocalPdfStorage(settings.local_storage_dir),
        publishing_http_client=mock_http,
    )
    with TestClient(app) as client:
        # Case 1: Short title "Deep learning" must reject unrelated arXiv paper; S2=rate_limited; Zenodo=timeout
        r1 = client.post(
            "/api/v1/publishing/check",
            json={"doi": "10.1038/nature14539", "save_to_tracker": False},
        )
        assert r1.status_code == 200
        d1 = r1.json()
        assert d1["platforms"]["crossref"]["found"] is True
        assert d1["platforms"]["arxiv"]["found"] is False
        assert d1["platforms"]["semantic_scholar"]["found"] is False
        assert d1["platforms"]["semantic_scholar"]["status"] == "rate_limited"
        assert d1["platforms"]["semantic_scholar"]["error"]
        assert d1["platforms"]["zenodo"]["found"] is False
        assert d1["platforms"]["zenodo"]["status"] == "timeout"
        assert d1["platforms"]["zenodo"]["error"]

        # Case 2: Title search rejects bogus CrossRef DOI while keeping exact OpenAlex & arXiv matches
        r2 = client.post(
            "/api/v1/publishing/check",
            json={"title": "Attention Is All You Need", "save_to_tracker": False},
        )
        assert r2.status_code == 200
        d2 = r2.json()
        assert d2["doi"] is None
        assert d2["platforms"]["crossref"]["found"] is False
        assert d2["platforms"]["openalex"]["found"] is True
        assert d2["platforms"]["arxiv"]["found"] is True

    mock_http.close()

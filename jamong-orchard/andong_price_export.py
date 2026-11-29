#!/usr/bin/env python3
import argparse
import re
from datetime import datetime
from pathlib import Path
from urllib.parse import urljoin

import requests
from bs4 import BeautifulSoup
from openpyxl import Workbook


def normalize_space(value: str) -> str:
    return " ".join(value.replace("\xa0", " ").split())


def parse_number(value: str):
    text = normalize_space(value).replace(",", "")
    return int(text) if text.isdigit() else value


def expand_table(table):
    rows = []
    spans = {}

    for row_index, tr in enumerate(table.find_all("tr")):
        row = []
        col_index = 0

        while (row_index, col_index) in spans:
            row.append(spans.pop((row_index, col_index)))
            col_index += 1

        for cell in tr.find_all(["td", "th"]):
            while (row_index, col_index) in spans:
                row.append(spans.pop((row_index, col_index)))
                col_index += 1

            text = normalize_space(cell.get_text(" ", strip=True))
            rowspan = int(cell.get("rowspan", 1))
            colspan = int(cell.get("colspan", 1))

            for _ in range(colspan):
                row.append(text)
                col_index += 1

            for next_row in range(row_index + 1, row_index + rowspan):
                for next_col in range(col_index - colspan, col_index):
                    spans[(next_row, next_col)] = text

        while (row_index, col_index) in spans:
            row.append(spans.pop((row_index, col_index)))
            col_index += 1

        rows.append(row)

    return rows


def parse_date(text: str):
    match = re.search(r"(\d{4})년\s*(\d{2})월\s*(\d{2})일", text)
    if not match:
        raise ValueError("페이지에서 날짜를 찾지 못했습니다.")
    return datetime.strptime("-".join(match.groups()), "%Y-%m-%d").date()


def collect_board_urls(board_url: str):
    session = requests.Session()
    urls = []
    seen = set()

    for page in range(1, 100):
        url = board_url if page == 1 else f"{board_url}&page={page}"
        response = session.get(url, timeout=20)
        response.raise_for_status()
        soup = BeautifulSoup(response.text, "html.parser")

        found_on_page = 0
        for anchor in soup.select("a[href*='board.php?bo_table='][href*='wr_id=']"):
            href = anchor.get("href", "")
            full_url = urljoin(response.url, href)
            if full_url not in seen:
                seen.add(full_url)
                urls.append(full_url)
                found_on_page += 1

        if found_on_page == 0:
            break

    return urls


def extract_rows(url: str, fruit: str, variety: str):
    response = requests.get(url, timeout=20)
    response.raise_for_status()
    soup = BeautifulSoup(response.text, "html.parser")

    date = parse_date(soup.get_text("\n", strip=True))
    target_table = None
    for table in soup.find_all("table"):
        text = normalize_space(table.get_text(" ", strip=True))
        if "평균단가" in text and "품 목" in text:
            target_table = table
            break

    if target_table is None:
        raise ValueError("시세표 테이블을 찾지 못했습니다.")

    extracted = []
    for row in expand_table(target_table):
        if len(row) != 9:
            continue
        if row[0] == fruit and row[1] == variety:
            extracted.append(
                {
                    "date": str(date),
                    "fruit": row[0],
                    "variety": row[1],
                    "unit": row[2],
                    "grade": row[3],
                    "weight": row[4],
                    "high_price": parse_number(row[5]),
                    "low_price": parse_number(row[6]),
                    "avg_price": parse_number(row[7]),
                    "trend": row[8],
                    "source_url": url,
                }
            )

    return extracted


def write_excel(rows, output_path: Path):
    workbook = Workbook()
    detail_sheet = workbook.active
    detail_sheet.title = "상세"
    headers = [
        "date",
        "fruit",
        "variety",
        "unit",
        "grade",
        "weight",
        "high_price",
        "low_price",
        "avg_price",
        "trend",
        "source_url",
    ]
    detail_sheet.append(headers)

    for row in rows:
        detail_sheet.append([row[key] for key in headers])

    summary_sheet = workbook.create_sheet("등급별평균단가")
    summary_headers = ["date", "grade", "avg_price"]
    summary_sheet.append(summary_headers)
    for row in rows:
        summary_sheet.append([row["date"], row["grade"], row["avg_price"]])

    workbook.save(output_path)


def main():
    parser = argparse.ArgumentParser(
        description="안동청과 일일시세표에서 특정 품종의 평균단가를 엑셀로 저장합니다."
    )
    parser.add_argument("urls", nargs="*", help="시세표 페이지 URL")
    parser.add_argument("--board-url", help="게시판 목록 URL")
    parser.add_argument("--fruit", default="사과", help="품목명")
    parser.add_argument("--variety", default="아리수", help="품종명")
    parser.add_argument(
        "--output",
        help="저장할 xlsx 파일 경로",
    )
    args = parser.parse_args()

    urls = list(args.urls)
    if args.board_url:
        urls.extend(collect_board_urls(args.board_url))
    if not urls:
        raise SystemExit("시세표 URL 또는 --board-url 을 입력해 주세요.")

    rows = []
    for url in urls:
        rows.extend(extract_rows(url, args.fruit, args.variety))

    if not rows:
        raise SystemExit("조건에 맞는 데이터가 없습니다.")

    output = Path(args.output) if args.output else Path(
        f"{args.fruit}_{args.variety}_시세표.xlsx"
    )
    write_excel(rows, output)
    print(output.resolve())


if __name__ == "__main__":
    main()

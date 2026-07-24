from app.services import create_reference


class Cases:
    def filter(self, *args):
        return self

    def count(self):
        return 12


class DB:
    query = lambda self, _: Cases()


def test_case_reference_is_human_readable():
    assert create_reference(DB(), "org").endswith("-000013")

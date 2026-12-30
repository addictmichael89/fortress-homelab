"""Reading a building book: the steps together must ask for exactly what is in the box."""
import numpy as np
from backend.assembler import view
from backend.assembler.manual import Ask, Kind, Step, settle

DOT = np.zeros((4, 4, 3), np.uint8)


def test_doubtful_matches_give_way_to_what_the_box_holds():
    a, b = Kind("1", "3023", 0, 2, DOT), Kind("2", "3069b", 0, 1, DOT)
    sure = Ask(2, DOT, a, 0.6, [(0.9, a), (0.3, b)])
    doubt = Ask(1, DOT, a, 0.02, [(0.5, a), (0.48, b)])
    assert settle([Step(1, 1, (0, 0, 0, 0), [sure, doubt])], [a, b]) == 1
    assert sure.kind is a and doubt.kind is b


def test_a_picture_that_does_not_fit_is_left_alone():
    a, b = Kind("1", "3023", 0, 1, DOT), Kind("2", "3001", 4, 1, DOT)
    one, two = (Ask(1, DOT, a, 0.9, [(0.95, a), (-1.5, b)]) for _ in range(2))
    assert settle([Step(1, 1, (0, 0, 0, 0), [one, two])], [a, b]) == 0 and one.kind is two.kind is a


def test_upside_down_is_a_camera_from_below():
    up, over = view.Camera(45, 30, 34.5), view.Camera(45, 30, 214.5)
    top, floor = np.array([0.0, -24.0, 0.0]), np.zeros(3)
    assert up.at(top)[1] < up.at(floor)[1] and over.at(top)[1] > over.at(floor)[1]          # LDraw's y points down

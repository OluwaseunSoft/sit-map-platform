CREATE VIRTUAL TABLE overview USING rtree(id,x0,x1,y0,y1,+zoom,+kind,+label,+geometry);
INSERT INTO overview SELECT * FROM features WHERE zoom <= 11;

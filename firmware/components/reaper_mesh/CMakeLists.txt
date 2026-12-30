idf_component_register(SRCS "radio_packet.cpp" "frame.cpp" "address_book.cpp" "mesh.cpp" "regional.cpp" "other_networks.cpp" INCLUDE_DIRS "include" REQUIRES reaper_protocol reaper_crypto)
target_compile_features(${COMPONENT_LIB} PUBLIC cxx_std_17)
